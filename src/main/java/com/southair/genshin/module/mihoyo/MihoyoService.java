package com.southair.genshin.module.mihoyo;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.southair.genshin.common.BusinessException;
import com.southair.genshin.common.GameType;
import com.southair.genshin.module.mihoyo.dto.MihoyoBindRequest;
import com.southair.genshin.module.mihoyo.dto.MihoyoBindingVO;
import com.southair.genshin.module.mihoyo.dto.MihoyoCheckInVO;
import com.southair.genshin.module.mihoyo.dto.MihoyoNoteVO;
import com.southair.genshin.module.mihoyo.dto.InventorySyncRequest;
import com.southair.genshin.module.mihoyo.dto.InventorySyncVO;
import com.southair.genshin.module.profile.ProfileService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 米游社账号服务：绑定、实时便笺、每日签到与自动签到。
 *
 * <p>实时便笺结果做 60 秒内存缓存，避免频繁刷新时反复请求官方接口。</p>
 */
@Service
public class MihoyoService {

    private static final Logger log = LoggerFactory.getLogger(MihoyoService.class);
    private static final DateTimeFormatter DATE_TIME = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss");
    private static final long NOTE_CACHE_MS = 60000L;
    /** 角色 / 成就 / 角色详情属于低频变化数据，缓存 5 分钟即可，点「刷新」可强制重新抓取 */
    private static final long RECORD_CACHE_MS = 5 * 60 * 1000L;
    private static final int MAX_AUTO_ATTEMPTS = 3;

    private final MihoyoBindingRepository repository;
    private final MihoyoApiClient apiClient;
    private final MihoyoAuthCipher cipher;
    private final ProfileService profileService;
    private final ObjectMapper objectMapper;
    private final Map<String, CachedNote> noteCache = new ConcurrentHashMap<>();
    private final Map<String, CachedJson> recordCache = new ConcurrentHashMap<>();
    /** 人机验证通过后的 x-rpc-challenge，按用户 + 游戏缓存 */
    private final Map<String, String> challengeCache = new ConcurrentHashMap<>();

    public MihoyoService(MihoyoBindingRepository repository, MihoyoApiClient apiClient,
                         MihoyoAuthCipher cipher, ProfileService profileService,
                         ObjectMapper objectMapper) {
        this.repository = repository;
        this.apiClient = apiClient;
        this.cipher = cipher;
        this.profileService = profileService;
        this.objectMapper = objectMapper;
    }

    /* ---------------- 绑定 ---------------- */

    public MihoyoBindingVO binding(Long userId, String game) {
        String type = GameType.normalize(game);
        MihoyoBinding binding = repository.findByUserIdAndGame(userId, type).orElse(null);
        return toBindingVO(binding, type);
    }

    public MihoyoBindingVO bind(Long userId, String game, MihoyoBindRequest request) {
        String type = GameType.normalize(game);
        String profileUid = GameType.profileUid(type);
        if (profileUid.isEmpty()) {
            throw new BusinessException("请先在顶部切换到具体 UID 档案，再绑定米游社账号");
        }
        String uid = request.getUid() == null ? "" : request.getUid().trim();
        if (!uid.matches("\\d{9,10}")) {
            throw new BusinessException("游戏 UID 应为 9–10 位数字");
        }
        if (!profileUid.equals(uid)) {
            throw new BusinessException("UID 与当前档案不一致，请切换档案后重试");
        }
        String server = serverOf(type, uid);
        MihoyoBinding binding = repository.findByUserIdAndGame(userId, type).orElse(null);
        profileService.ensure(userId, GameType.base(type), profileUid);
        String cookie;
        String accountId;
        boolean reuseCookie = request.getCookie() == null || request.getCookie().trim().isEmpty();
        if (reuseCookie) {
            if (binding == null) {
                throw new BusinessException("首次绑定请粘贴米游社 Cookie");
            }
            cookie = cipher.decrypt(binding.getCookieCipher());
            accountId = binding.getAccountId();
        } else {
            cookie = normalizeCookie(request.getCookie());
            Map<String, String> cookieMap = parseCookie(cookie);
            accountId = firstNonEmpty(cookieMap.get("ltuid_v2"), cookieMap.get("ltuid"),
                    cookieMap.get("account_id"), cookieMap.get("stuid"));
            if (accountId == null) {
                throw new BusinessException("Cookie 中缺少 ltuid / account_id，请复制完整的米游社 Cookie");
            }
            if (!cookieMap.containsKey("ltoken") && !cookieMap.containsKey("ltoken_v2")
                    && !cookieMap.containsKey("cookie_token")) {
                throw new BusinessException("Cookie 中缺少 ltoken / cookie_token，请重新登录米游社后再复制");
            }
        }

        // 能成功读取便笺才保存，避免存下一份无效凭证；
        // 但风控（5003 等）需要先保存凭证才能进入人机验证，所以这类错误延后抛出
        MihoyoApiException risk = null;
        try {
            apiClient.dailyNote(type, uid, server, cookie, challengeOf(userId, type));
        } catch (MihoyoApiException e) {
            if (needsVerification(e.getRetcode())) {
                // 组件接口可用时不需要人机验证，直接按绑定成功处理
                if (GameType.isStarRail(type) || apiClient.dailyNoteWidget(cookie) == null) {
                    risk = e;
                }
            } else {
                throw friendly(e);
            }
        }

        if (binding == null) {
            binding = new MihoyoBinding();
        }
        binding.setUserId(userId);
        binding.setGame(type);
        binding.setUid(uid);
        binding.setServer(server);
        binding.setAccountId(accountId);
        binding.setCookieCipher(cipher.encrypt(cookie));
        binding.setAutoCheckIn(request.isAutoCheckIn());
        repository.save(binding);
        noteCache.remove(cacheKey(userId, type));
        clearRecordCache(userId, type);
        if (risk != null) {
            throw friendly(risk);
        }
        return toBindingVO(binding, type);
    }

    public void unbind(Long userId, String game) {
        String type = GameType.normalize(game);
        repository.findByUserIdAndGame(userId, type).ifPresent(repository::delete);
        noteCache.remove(cacheKey(userId, type));
        challengeCache.remove(cacheKey(userId, type));
        clearRecordCache(userId, type);
    }

    public MihoyoBindingVO setAuto(Long userId, String game, boolean enabled) {
        String type = GameType.normalize(game);
        MihoyoBinding binding = repository.findByUserIdAndGame(userId, type)
                .orElseThrow(() -> new BusinessException("还没有绑定米游社账号"));
        binding.setAutoCheckIn(enabled);
        repository.save(binding);
        return toBindingVO(binding, type);
    }

    /* ---------------- 人机验证 ---------------- */

    /** 申请人机验证参数，前端用极验组件完成滑动验证 */
    public Map<String, String> verification(Long userId, String game) {
        String type = GameType.normalize(game);
        MihoyoBinding binding = requireBinding(userId, type);
        String cookie = cipher.decrypt(binding.getCookieCipher());
        // 先制造一次真实的被拒请求，拿到它的路径与 x-trace-id 作为验证上下文；
        // 没有上下文的验证提交会被米游社判成「验证已失效或未通过」
        if (!apiClient.hasRiskContext() && !GameType.isStarRail(type)) {
            try {
                apiClient.characterList(binding.getUid(), binding.getServer(), cookie, null);
            } catch (Exception ignored) {
                // 这里只关心风控上下文，失败是预期结果
            }
        }
        try {
            Map<String, String> result = apiClient.createVerification(cookie, type);
            if (result.get("gt") == null || result.get("gt").isEmpty()
                    || result.get("challenge") == null || result.get("challenge").isEmpty()) {
                // 米游社认为当前环境无需验证：直接让前端重试便笺
                return java.util.Collections.singletonMap("noNeed", "1");
            }
            return result;
        } catch (MihoyoApiException e) {
            String message = e.getMessage() == null ? "" : e.getMessage();
            if (message.contains("无需验证") || message.contains("不需要验证")) {
                return java.util.Collections.singletonMap("noNeed", "1");
            }
            throw friendly(e);
        }
    }

    /** 提交极验结果，成功后缓存 x-rpc-challenge 供便笺接口复用 */
    public void verify(Long userId, String game, String challenge, String validate, String seccode) {
        String type = GameType.normalize(game);
        MihoyoBinding binding = requireBinding(userId, type);
        if (challenge == null || challenge.trim().isEmpty()
                || validate == null || validate.trim().isEmpty()) {
            throw new BusinessException("验证参数不完整，请重新完成人机验证");
        }
        // 极验组件的 seccode 原样提交；客户端在失败时会再尝试 validate|jordan
        String seccodeValue = seccode == null ? "" : seccode.trim();
        String token;
        try {
            token = apiClient.verifyVerification(cipher.decrypt(binding.getCookieCipher()),
                    challenge.trim(), validate.trim(), seccodeValue);
        } catch (MihoyoApiException e) {
            throw friendly(e);
        }
        if (token == null || token.isEmpty()) {
            throw new BusinessException("米游社没有返回验证结果，请重试");
        }
        challengeCache.put(cacheKey(userId, type), token);
        noteCache.remove(cacheKey(userId, type));
    }

    private String challengeOf(Long userId, String game) {
        return challengeCache.get(cacheKey(userId, game));
    }

    /* ---------------- 实时便笺 ---------------- */

    public MihoyoNoteVO note(Long userId, String game, boolean force) {
        String type = GameType.normalize(game);
        MihoyoBinding binding = repository.findByUserIdAndGame(userId, type).orElse(null);
        if (binding == null) {
            MihoyoNoteVO empty = new MihoyoNoteVO();
            empty.setBound(false);
            empty.setGame(type);
            return empty;
        }
        String key = cacheKey(userId, type);
        CachedNote cached = noteCache.get(key);
        if (!force && cached != null && System.currentTimeMillis() - cached.fetchedAt < NOTE_CACHE_MS) {
            cached.note.setCheckedInToday(isToday(binding.getLastCheckInDate()));
            cached.note.setLastCheckInMessage(binding.getLastCheckInMessage());
            return cached.note;
        }

        String cookie = cipher.decrypt(binding.getCookieCipher());
        JsonNode data;
        try {
            data = apiClient.dailyNote(type, binding.getUid(), binding.getServer(), cookie,
                    challengeOf(userId, type));
        } catch (MihoyoApiException e) {
            // 风控时先用组件接口兜底：只需要 stoken，不触发人机验证
            JsonNode widget = null;
            if (!GameType.isStarRail(type) && needsVerification(e.getRetcode())) {
                widget = apiClient.dailyNoteWidget(cookie);
            }
            if (widget == null) {
                throw friendly(e);
            }
            data = widget;
        }
        MihoyoNoteVO note = GameType.isStarRail(type)
                ? buildStarRailNote(binding, data)
                : buildGenshinNote(binding, data);
        noteCache.put(key, new CachedNote(note, System.currentTimeMillis()));
        return note;
    }

    /* ---------------- 签到 ---------------- */

    public MihoyoCheckInVO checkIn(Long userId, String game) {
        String type = GameType.normalize(game);
        MihoyoBinding binding = requireBinding(userId, type);
        MihoyoApiClient.SignResult result;
        try {
            result = apiClient.signIn(type, binding.getUid(), binding.getServer(),
                    cipher.decrypt(binding.getCookieCipher()));
        } catch (MihoyoApiException e) {
            throw friendly(e);
        }

        String today = LocalDate.now().toString();
        binding.setLastCheckInDate(today);
        binding.setLastCheckInMessage(result.getMessage());
        binding.setLastCheckInAt(LocalDateTime.now());
        binding.setLastAttemptDate(today);
        binding.setAttemptCount(binding.getAttemptCount() + 1);
        repository.save(binding);
        noteCache.remove(cacheKey(userId, type));

        MihoyoCheckInVO vo = new MihoyoCheckInVO();
        vo.setSuccess(true);
        vo.setAlreadySigned(result.isAlreadySigned());
        vo.setMessage(result.getMessage());
        vo.setDate(today);
        vo.setRewardName(result.getRewardName());
        return vo;
    }

    /**
     * 自动签到：程序运行期间定期检查，每个账号每天最多尝试 3 次，成功当天不再重复。
     */
    public void autoCheckInDue() {
        List<MihoyoBinding> bindings = repository.findByAutoCheckInTrue();
        if (bindings.isEmpty()) {
            return;
        }
        String today = LocalDate.now().toString();
        for (MihoyoBinding binding : bindings) {
            if (today.equals(binding.getLastCheckInDate())) {
                continue;
            }
            if (today.equals(binding.getLastAttemptDate()) && binding.getAttemptCount() >= MAX_AUTO_ATTEMPTS) {
                continue;
            }
            if (!today.equals(binding.getLastAttemptDate())) {
                binding.setLastAttemptDate(today);
                binding.setAttemptCount(0);
            }
            binding.setAttemptCount(binding.getAttemptCount() + 1);
            binding.setLastCheckInAt(LocalDateTime.now());
            repository.save(binding);

            try {
                MihoyoApiClient.SignResult result = apiClient.signIn(binding.getGame(),
                        binding.getUid(), binding.getServer(),
                        cipher.decrypt(binding.getCookieCipher()));
                binding.setLastCheckInDate(today);
                binding.setLastCheckInMessage(result.getMessage());
                repository.save(binding);
                noteCache.remove(cacheKey(binding.getUserId(), binding.getGame()));
                log.info("米游社自动签到完成：game={}, uid={}", binding.getGame(), binding.getUid());
            } catch (Exception e) {
                String reason = e instanceof MihoyoApiException
                        ? friendly((MihoyoApiException) e).getMessage()
                        : (e.getMessage() == null ? "未知错误" : e.getMessage());
                binding.setLastCheckInMessage("自动签到失败：" + reason);
                repository.save(binding);
                log.warn("米游社自动签到失败：game={}, uid={}, reason={}",
                        binding.getGame(), binding.getUid(), reason);
            }
        }
    }

    /**
     * 同步官方养成计算背包：返回材料持有量与缺口。
     */
    public InventorySyncVO syncInventory(Long userId, String game, InventorySyncRequest request) {
        String type = GameType.normalize(game);
        if (GameType.isStarRail(type)) {
            throw new BusinessException("背包同步目前仅支持原神");
        }
        MihoyoBinding binding = requireBinding(userId, type);
        try {
            return apiClient.syncInventory(binding.getUid(), binding.getServer(),
                    cipher.decrypt(binding.getCookieCipher()), request);
        } catch (MihoyoApiException e) {
            throw friendly(e);
        }
    }

    /**
     * 同步成就完成状态：原神走 POST /api/achievement，星铁走 /hkrpg/api/achievement_info。
     *
     * <p>两个游戏的成就接口都只给「系列完成度」或部分条目，所以额外补一次 index 请求，
     * 把官方统计的 achievement_number 一起返回，前端用它显示真实的已完成数量。</p>
     */
    public com.fasterxml.jackson.databind.JsonNode achievements(Long userId, String game, boolean force) {
        String type = GameType.normalize(game);
        MihoyoBinding binding = requireBinding(userId, type);
        String key = cacheKey(userId, type) + "|achievements";
        CachedJson cached = cachedJson(key, force);
        if (cached != null) {
            return cached.data;
        }
        String cookie = cipher.decrypt(binding.getCookieCipher());
        String challenge = challengeOf(userId, type);
        try {
            com.fasterxml.jackson.databind.JsonNode data = GameType.isStarRail(type)
                    ? starRailAchievementData(binding, cookie, challenge)
                    : apiClient.achievements(binding.getUid(), binding.getServer(), cookie, challenge);
            return rememberJson(key, attachOfficialStats(data, binding, type, cookie, challenge));
        } catch (MihoyoApiException e) {
            throw friendly(e);
        }
    }

    /**
     * 星铁成就优先读逐条接口（rpgcultivate，含每条 finished）；取不到时退回战绩 achievement_info（只有系列进度）。
     *
     * <p>逐条接口沿用米游社成就 / 养成工具页的登录态，部分账号的 Cookie 没有
     * <code>e_hkrpg_token</code> 时会失败，此时仍保证系列进度与官方完成数可用。</p>
     */
    private com.fasterxml.jackson.databind.JsonNode starRailAchievementData(
            MihoyoBinding binding, String cookie, String challenge) {
        try {
            com.fasterxml.jackson.databind.JsonNode detail = apiClient.starRailAchievementDetails(
                    binding.getUid(), binding.getServer(), cookie);
            if (detail.path("achievement_list").isArray() && detail.path("achievement_list").size() > 0) {
                return detail;
            }
        } catch (BusinessException | MihoyoApiException ignored) {
            // 逐条接口不可用，继续走战绩系列进度
        }
        return apiClient.starRailAchievements(binding.getUid(), binding.getServer(), cookie, challenge);
    }

    /** 把 index 接口里的官方成就统计塞进返回对象，前端据此显示准确数量 */
    private com.fasterxml.jackson.databind.JsonNode attachOfficialStats(
            com.fasterxml.jackson.databind.JsonNode data, MihoyoBinding binding, String type,
            String cookie, String challenge) {
        if (!(data instanceof com.fasterxml.jackson.databind.node.ObjectNode)) {
            return data;
        }
        com.fasterxml.jackson.databind.node.ObjectNode object = (com.fasterxml.jackson.databind.node.ObjectNode) data;
        if (object.has("stats")) {
            return object;
        }
        try {
            com.fasterxml.jackson.databind.JsonNode stats = apiClient.playerIndex(
                    type, binding.getUid(), binding.getServer(), cookie, challenge).path("stats");
            if (stats.isObject()) {
                object.set("stats", stats);
            }
        } catch (Exception ignored) {
            // 统计拿不到就只返回成就数据本身
        }
        return object;
    }

    /**
     * 已拥有角色列表：原神走 character/list，星铁走 hkrpg/avatar/info。
     *
     * <p>星铁返回的 avatar_list 结构与原神不同，这里统一归一化成
     * <code>{list:[{base:{name,rarity,actived_constellation_num},weapon:{name,rarity,affix_level}}]}</code>，
     * 让收藏页「从米游社同步」两个游戏共用一套解析。</p>
     */
    public com.fasterxml.jackson.databind.JsonNode characters(Long userId, String game, boolean force) {
        String type = GameType.normalize(game);
        MihoyoBinding binding = requireBinding(userId, type);
        String key = cacheKey(userId, type) + "|characters";
        CachedJson cached = cachedJson(key, force);
        if (cached != null) {
            return cached.data;
        }
        String cookie = cipher.decrypt(binding.getCookieCipher());
        String challenge = challengeOf(userId, type);
        try {
            com.fasterxml.jackson.databind.JsonNode data = GameType.isStarRail(type)
                    ? normalizeStarRailCharacters(apiClient.starRailCharacters(binding.getUid(),
                            binding.getServer(), cookie, challenge))
                    : apiClient.characterList(binding.getUid(), binding.getServer(), cookie, challenge);
            return rememberJson(key, data);
        } catch (MihoyoApiException e) {
            throw friendly(e);
        }
    }

    /** 星铁 avatar_list -> 与原神角色列表一致的结构，方便前端同步收藏 */
    private JsonNode normalizeStarRailCharacters(JsonNode data) {
        ObjectNode result = objectMapper.createObjectNode();
        ArrayNode list = result.putArray("list");
        for (JsonNode avatar : data.path("avatar_list")) {
            String name = avatar.path("name").asText("");
            if (name.isEmpty()) {
                continue;
            }
            ObjectNode item = list.addObject();
            ObjectNode base = item.putObject("base");
            base.put("name", name);
            base.put("rarity", avatar.path("rarity").asInt(0));
            // 星铁的 rank 就是星魂（命座）层数 0–6
            base.put("actived_constellation_num", avatar.path("rank").asInt(0));
            JsonNode equip = avatar.path("equip");
            if (equip.isObject() && !equip.path("name").asText("").isEmpty()) {
                ObjectNode weapon = item.putObject("weapon");
                weapon.put("name", equip.path("name").asText(""));
                weapon.put("rarity", equip.path("rarity").asInt(0));
                // 光锥的 rank 是叠影（精炼）等级 1–5
                weapon.put("affix_level", equip.path("rank").asInt(1));
            }
        }
        return result;
    }

    /**
     * 角色详情：面板、武器、已装备圣遗物。
     */
    public com.fasterxml.jackson.databind.JsonNode characterDetail(Long userId, String game,
                                                                 long avatarId, boolean force) {
        String type = GameType.normalize(game);
        if (GameType.isStarRail(type)) {
            throw new BusinessException("角色面板目前仅支持原神");
        }
        MihoyoBinding binding = requireBinding(userId, type);
        String key = cacheKey(userId, type) + "|character|" + avatarId;
        CachedJson cached = cachedJson(key, force);
        if (cached != null) {
            return cached.data;
        }
        try {
            return rememberJson(key, apiClient.characterDetail(binding.getUid(), binding.getServer(),
                    cipher.decrypt(binding.getCookieCipher()), avatarId, challengeOf(userId, type)));
        } catch (MihoyoApiException e) {
            throw friendly(e);
        }
    }

    /* ---------------- 抓取缓存 ---------------- */

    /** 命中未过期的缓存直接返回，force 或过期返回 null */
    private CachedJson cachedJson(String key, boolean force) {
        if (force) {
            return null;
        }
        CachedJson cached = recordCache.get(key);
        if (cached == null) {
            return null;
        }
        if (System.currentTimeMillis() - cached.fetchedAt > RECORD_CACHE_MS) {
            recordCache.remove(key);
            return null;
        }
        return cached;
    }

    private JsonNode rememberJson(String key, JsonNode data) {
        if (data != null && !data.isMissingNode()) {
            recordCache.put(key, new CachedJson(data, System.currentTimeMillis()));
        }
        return data;
    }

    /** 绑定变动后清掉该档案的所有抓取缓存 */
    private void clearRecordCache(Long userId, String type) {
        String prefix = cacheKey(userId, type) + "|";
        recordCache.keySet().removeIf(key -> key.startsWith(prefix));
    }

    private static final class CachedJson {
        private final JsonNode data;
        private final long fetchedAt;

        private CachedJson(JsonNode data, long fetchedAt) {
            this.data = data;
            this.fetchedAt = fetchedAt;
        }
    }

    /* ---------------- 便笺字段归一化 ---------------- */

    private MihoyoNoteVO buildGenshinNote(MihoyoBinding binding, JsonNode data) {
        List<MihoyoNoteVO.Metric> metrics = new ArrayList<>();
        int resin = data.path("current_resin").asInt();
        int maxResin = data.path("max_resin").asInt(160);
        long resinRecover = data.path("resin_recovery_time").asLong();
        metrics.add(new MihoyoNoteVO.Metric("resin", "原粹树脂", resin + " / " + maxResin,
                resin >= maxResin ? "已达上限" : durationText(resinRecover), percent(resin, maxResin)));

        int task = data.path("finished_task_num").asInt();
        int taskTotal = data.path("total_task_num").asInt(4);
        boolean extra = data.path("is_extra_task_reward_received").asBoolean(false);
        metrics.add(new MihoyoNoteVO.Metric("task", "每日委托", task + " / " + taskTotal,
                extra ? "额外奖励已领取" : "额外奖励未领取", percent(task, taskTotal)));

        int coin = data.path("current_home_coin").asInt();
        int coinMax = data.path("max_home_coin").asInt();
        if (coinMax > 0) {
            long coinRecover = data.path("home_coin_recovery_time").asLong();
            metrics.add(new MihoyoNoteVO.Metric("home", "洞天宝钱", coin + " / " + coinMax,
                    coin >= coinMax ? "已存满" : durationText(coinRecover), percent(coin, coinMax)));
        }

        int week = data.path("remain_resin_discount_num").asInt();
        int weekMax = data.path("resin_discount_num_limit").asInt();
        if (weekMax > 0) {
            metrics.add(new MihoyoNoteVO.Metric("weekly", "周本折扣", week + " / " + weekMax,
                    "本周剩余次数", percent(week, weekMax)));
        }

        int expedition = data.path("current_expedition_num").asInt();
        int expeditionMax = data.path("max_expedition_num").asInt();
        if (expeditionMax > 0) {
            metrics.add(new MihoyoNoteVO.Metric("expedition", "探索派遣", expedition + " / " + expeditionMax,
                    "进行中的派遣", percent(expedition, expeditionMax)));
        }

        MihoyoNoteVO note = baseNote(binding);
        note.setMetrics(metrics);
        note.setExtraText(transformerText(data.path("transformer")));
        return note;
    }

    private MihoyoNoteVO buildStarRailNote(MihoyoBinding binding, JsonNode data) {
        List<MihoyoNoteVO.Metric> metrics = new ArrayList<>();
        int stamina = data.path("current_stamina").asInt();
        int staminaMax = data.path("max_stamina").asInt(240);
        long staminaRecover = data.path("stamina_recover_time").asLong();
        metrics.add(new MihoyoNoteVO.Metric("resin", "开拓力", stamina + " / " + staminaMax,
                stamina >= staminaMax ? "已达上限" : durationText(staminaRecover),
                percent(stamina, staminaMax)));

        int train = data.path("current_train_score").asInt();
        int trainMax = data.path("max_train_score").asInt();
        if (trainMax > 0) {
            metrics.add(new MihoyoNoteVO.Metric("task", "每日实训", train + " / " + trainMax,
                    "今日实训进度", percent(train, trainMax)));
        }

        int rogue = data.path("current_rogue_score").asInt();
        int rogueMax = data.path("max_rogue_score").asInt();
        if (rogueMax > 0) {
            metrics.add(new MihoyoNoteVO.Metric("home", "模拟宇宙积分", rogue + " / " + rogueMax,
                    "本周积分", percent(rogue, rogueMax)));
        }

        int expedition = data.path("accepted_epedition_num").asInt(
                data.path("accepted_expedition_num").asInt());
        int expeditionMax = data.path("total_expedition_num").asInt();
        if (expeditionMax > 0) {
            metrics.add(new MihoyoNoteVO.Metric("expedition", "委托派遣", expedition + " / " + expeditionMax,
                    "进行中的派遣", percent(expedition, expeditionMax)));
        }

        MihoyoNoteVO note = baseNote(binding);
        note.setMetrics(metrics);
        return note;
    }

    private MihoyoNoteVO baseNote(MihoyoBinding binding) {
        MihoyoNoteVO note = new MihoyoNoteVO();
        note.setBound(true);
        note.setGame(binding.getGame());
        note.setUid(binding.getUid());
        note.setServer(binding.getServer());
        note.setAutoCheckIn(binding.isAutoCheckIn());
        note.setCheckedInToday(isToday(binding.getLastCheckInDate()));
        note.setLastCheckInMessage(binding.getLastCheckInMessage());
        note.setFetchedAt(System.currentTimeMillis());
        return note;
    }

    private String transformerText(JsonNode transformer) {
        if (transformer == null || transformer.isMissingNode()) {
            return "";
        }
        if (!transformer.path("obtained").asBoolean(false)) {
            return "参量质变仪：未获得";
        }
        JsonNode recovery = transformer.path("recovery_time");
        if (recovery.path("reached").asBoolean(false)) {
            return "参量质变仪：已就绪";
        }
        long seconds = recovery.path("Day").asLong() * 86400
                + recovery.path("Hour").asLong() * 3600
                + recovery.path("Minute").asLong() * 60
                + recovery.path("Second").asLong();
        return seconds <= 0 ? "参量质变仪：已就绪" : "参量质变仪：还需 " + longDuration(seconds);
    }

    /* ---------------- 工具方法 ---------------- */

    private MihoyoBinding requireBinding(Long userId, String game) {
        return repository.findByUserIdAndGame(userId, game)
                .orElseThrow(() -> new BusinessException("还没有绑定米游社账号，请先到设置页绑定"));
    }

    private MihoyoBindingVO toBindingVO(MihoyoBinding binding, String game) {
        MihoyoBindingVO vo = new MihoyoBindingVO();
        vo.setGame(game);
        if (binding == null) {
            vo.setBound(false);
            return vo;
        }
        vo.setBound(true);
        vo.setUid(binding.getUid());
        vo.setServer(binding.getServer());
        vo.setAccount(maskAccount(binding.getAccountId()));
        vo.setAutoCheckIn(binding.isAutoCheckIn());
        vo.setLastCheckInDate(binding.getLastCheckInDate());
        vo.setLastCheckInMessage(binding.getLastCheckInMessage());
        vo.setCheckedInToday(isToday(binding.getLastCheckInDate()));
        if (binding.getLastCheckInAt() != null) {
            vo.setLastCheckInAt(binding.getLastCheckInAt().format(DATE_TIME));
        }
        return vo;
    }

    private String serverOf(String game, String uid) {
        char first = uid.charAt(0);
        if (GameType.isStarRail(game)) {
            if (first == '1' || first == '2') {
                return "prod_gf_cn";
            }
            if (first == '5') {
                return "prod_qd_cn";
            }
            throw new BusinessException("暂只支持国服米游社账号（星铁 UID 1/2/5 开头）");
        }
        if (first == '1' || first == '2' || first == '3' || first == '4') {
            return "cn_gf01";
        }
        if (first == '5') {
            return "cn_qd01";
        }
        throw new BusinessException("暂只支持国服米游社账号（原神 UID 1–5 开头）");
    }

    private String normalizeCookie(String raw) {
        String text = raw == null ? "" : raw.trim();
        if (text.toLowerCase().startsWith("cookie:")) {
            text = text.substring(7).trim();
        }
        text = text.replace("\r", "").replace("\n", "");
        if (text.isEmpty()) {
            throw new BusinessException("请粘贴米游社 Cookie");
        }
        if (text.length() > 4000) {
            throw new BusinessException("Cookie 内容过长，请只粘贴必要字段");
        }
        return text;
    }

    private Map<String, String> parseCookie(String cookie) {
        Map<String, String> map = new HashMap<>();
        for (String part : cookie.split(";")) {
            int index = part.indexOf('=');
            if (index <= 0) {
                continue;
            }
            String key = part.substring(0, index).trim();
            String value = part.substring(index + 1).trim();
            if (!key.isEmpty() && !value.isEmpty()) {
                map.put(key, value);
            }
        }
        return map;
    }

    private String firstNonEmpty(String... values) {
        for (String value : values) {
            if (value != null && !value.trim().isEmpty()) {
                return value.trim();
            }
        }
        return null;
    }

    private String maskAccount(String accountId) {
        if (accountId == null || accountId.isEmpty()) {
            return "";
        }
        if (accountId.length() <= 4) {
            return "****";
        }
        return accountId.substring(0, 2) + "****" + accountId.substring(accountId.length() - 2);
    }

    private static boolean needsVerification(int code) {
        return code == 5003 || code == 10035 || code == 10041 || code == 1034;
    }

    private BusinessException friendly(MihoyoApiException e) {
        int code = e.getRetcode();
        if (code == -100 || code == -101 || code == 1008 || code == 10001) {
            return new BusinessException("米游社 Cookie 已失效，请在设置中重新获取并绑定");
        }
        if (code == 10306) {
            String detail = e.getMessage() == null ? "" : e.getMessage().trim();
            return new BusinessException(code, "人机验证已失效或未通过，请关闭弹窗后重新验证"
                    + (detail.isEmpty() ? "" : "（" + detail + "）"));
        }
        if (needsVerification(code)) {
            return new BusinessException(code, "米游社要求人机验证（错误码 " + code
                    + "）：请在设置页点「扫码登录」重新登录一次（扫码登录会同时写入 stoken，"
                    + "之后便笺走免验证通道，不再需要滑动验证）；"
                    + "也可以先点「人机验证」完成滑动验证。"
                    + "若仍失败，请到米游社 App「我的 → 设置 → 隐私设置」开启游戏数据共享");
        }
        if (code == 10102) {
            return new BusinessException("这个账号今天已经签到过了");
        }
        String message = e.getMessage();
        if (message == null || message.trim().isEmpty()) {
            message = "错误码 " + code;
        }
        return new BusinessException("米游社返回：" + message);
    }

    private boolean isToday(String date) {
        return LocalDate.now().toString().equals(date);
    }

    private static int percent(int value, int max) {
        if (max <= 0) {
            return 0;
        }
        int result = (int) Math.round(value * 100.0 / max);
        return Math.max(0, Math.min(100, result));
    }

    private static String durationText(long seconds) {
        if (seconds <= 0) {
            return "已回满";
        }
        long hours = seconds / 3600;
        long minutes = (seconds % 3600) / 60;
        if (hours > 0) {
            return hours + " 小时 " + minutes + " 分钟后回满";
        }
        return Math.max(minutes, 1) + " 分钟后回满";
    }

    private static String longDuration(long seconds) {
        long days = seconds / 86400;
        long hours = (seconds % 86400) / 3600;
        long minutes = (seconds % 3600) / 60;
        if (days > 0) {
            return days + " 天 " + hours + " 小时";
        }
        if (hours > 0) {
            return hours + " 小时 " + minutes + " 分";
        }
        return Math.max(minutes, 1) + " 分钟";
    }

    private String cacheKey(Long userId, String game) {
        return userId + ":" + game;
    }

    private static class CachedNote {

        private final MihoyoNoteVO note;
        private final long fetchedAt;

        private CachedNote(MihoyoNoteVO note, long fetchedAt) {
            this.note = note;
            this.fetchedAt = fetchedAt;
        }
    }
}
