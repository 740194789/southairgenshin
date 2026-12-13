package com.southair.genshin.module.mihoyo;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.southair.genshin.common.BusinessException;
import com.southair.genshin.common.GameType;
import com.southair.genshin.module.mihoyo.dto.InventorySyncRequest;
import com.southair.genshin.module.mihoyo.dto.InventorySyncVO;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClientResponseException;
import org.springframework.web.client.RestTemplate;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 米游社国服接口客户端：实时便笺 + 每日签到。
 *
 * <p>只调用只读的便笺接口与签到接口，不读取游戏内存、不模拟键鼠。
 * 请求需要 Web 端 DS 签名，签名参数放在配置里，官方调整时可覆盖。</p>
 */
@Component
public class MihoyoApiClient {

    private static final String WEB_REFERER = "https://webstatic.mihoyo.com/";
    private static final String SIGN_REFERER = "https://webstatic.mihoyo.com/bbs/event/signin-ys/index.html";
    private static final String DEVICE_FP_URL = "https://public-data-api.mihoyo.com/device-fp/api/getFp";
    private static final String CARD_API = "/game_record/app/card/wapi";
    private static final String DAILY_NOTE_PATH = "/game_record/app/genshin/api/dailyNote";
    /** 人机验证声明的目标接口：去掉 /game_record 前缀的相对路径（官方口径） */
    private static final String CHALLENGE_PATH = "/app/genshin/api/dailyNote";
    private static final String CHALLENGE_PATH_STARRAIL = "/app/hkrpg/api/note";
    /** 人机验证与业务请求的挑战头：只在 create / verify 两步上出现 */
    private static final String CHALLENGE_GAME = "2";
    private static final String CHALLENGE_PAGE = "/ys";
    /** 便笺组件接口：被风控（5003 / 1034）时的免验证兜底，只需要 stoken */
    private static final String WIDGET_PATH = "/game_record/app/genshin/aapi/widget/v2?game_id=2";
    /** 验证 / 组件接口使用的移动端版本与 UA，与战绩网页端不同 */
    private static final String MOBILE_APP_VERSION = "2.112.0";
    private static final String MOBILE_USER_AGENT =
            "Mozilla/5.0 (Linux; Android 12; Unspecified Device) AppleWebKit/537.36 "
                    + "(KHTML, like Gecko) Version/4.0 Chrome/103.0.5060.129 Mobile Safari/537.36 miHoYoBBS/2.112.0";
    /** 签到接口使用独立盐值与旧式 DS（不含 body / query） */
    private static final String SIGN_DS_SALT = "9nQiU3AV0rJSIBWgdynfoGMGKaklfbM7";
    /** App 客户端（client_type=2）使用的 DS 盐值：带 stoken 的会话走这条通道可以避开网页风控 */
    private static final String APP_DS_SALT = "t0qEgfub6cvueAPgR5m9aQWWVciEer7v";
    private static final int APP_CLIENT_TYPE = 2;
    /** 签到沿用一直可用的版本与 UA，不与战绩接口的新版本混用 */
    private static final String SIGN_APP_VERSION = "2.95.1";
    private static final String SIGN_USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) miHoYoBBS/2.95.1";
    /** 战绩接口用桌面 Chrome UA（与 client_type=5 配套，社区实测无风控的组合） */
    private static final String DESKTOP_USER_AGENT =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36";
    private static final char[] RANDOM_CHARS =
            "0123456789abcdefghijklmnopqrstuvwxyz".toCharArray();
    private static final SecureRandom RANDOM = new SecureRandom();

    private final Map<String, String> deviceFpCache = new ConcurrentHashMap<>();

    /** 最近一次被风控拒掉的请求：路径与 x-trace-id，人机验证时要用它声明「为哪个请求解封」 */
    private volatile String lastRiskPath = "";
    private volatile String lastRiskTrace = "";
    /** 申请验证时实际发出去的挑战上下文，提交验证时必须原样复用 */
    private volatile Map<String, String> lastChallengeHeaders = null;

    private final MihoyoProperties properties;
    private final ObjectMapper objectMapper;
    private final RestTemplate restTemplate;

    public MihoyoApiClient(MihoyoProperties properties, ObjectMapper objectMapper) {
        this.properties = properties;
        this.objectMapper = objectMapper;
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(8000);
        factory.setReadTimeout(15000);
        this.restTemplate = new RestTemplate(factory);
    }

    /**
     * 获取实时便笺原始数据（data 节点）。
     */
    public JsonNode dailyNote(String game, String uid, String server, String cookie) {
        return dailyNote(game, uid, server, cookie, null);
    }

    /**
     * 获取实时便笺；challenge 为通过人机验证后拿到的 x-rpc-challenge 令牌。
     */
    public JsonNode dailyNote(String game, String uid, String server, String cookie, String challenge) {
        String query = "server=" + server + "&role_id=" + uid;
        String path = GameType.isStarRail(game)
                ? "/game_record/app/hkrpg/api/note"
                : "/game_record/app/genshin/api/dailyNote";
        String url = properties.getRecordBase() + path + "?" + query;
        JsonNode root = recordRequest(HttpMethod.GET, url, query, null, cookie, game, challenge);
        ensureOk(root);
        return root.path("data");
    }

    /**
     * 便笺组件接口：被风控（5003 / 1034）时的免验证兜底。
     *
     * <p>只需要 Cookie 里的 stoken / stuid（扫码登录会写入），不触发人机验证；
     * 返回结构与便笺 data 基本一致。缺少 stoken 或接口失败时返回 null。</p>
     */
    public JsonNode dailyNoteWidget(String cookie) {
        String widgetCookie = widgetCookie(cookie);
        if (widgetCookie.isEmpty()) {
            return null;
        }
        String query = "game_id=2";
        String url = properties.getRecordBase() + WIDGET_PATH;
        HttpHeaders headers = new HttpHeaders();
        headers.set("Cookie", widgetCookie);
        headers.set("User-Agent", MOBILE_USER_AGENT);
        headers.set("Referer", WEB_REFERER);
        headers.set("Origin", "https://webstatic.mihoyo.com");
        headers.set("Accept", "application/json, text/plain, */*");
        headers.set("Accept-Language", "zh-CN,zh;q=0.9,en-US;q=0.8,en;q=0.7");
        headers.set("X-Requested-With", "com.mihoyo.hyperion");
        headers.set("DS", widgetDs(query));
        headers.set("x-rpc-app_version", MOBILE_APP_VERSION);
        headers.set("x-rpc-client_type", String.valueOf(properties.getClientType()));
        headers.set("x-rpc-device_id", deviceId(cookie));
        headers.set("x-rpc-channel", "miyousheluodi");

        HttpEntity<String> entity = new HttpEntity<>(headers);
        String response;
        try {
            response = restTemplate.exchange(java.net.URI.create(url), HttpMethod.GET,
                    entity, String.class).getBody();
        } catch (RestClientResponseException e) {
            response = e.getResponseBodyAsString();
        } catch (Exception e) {
            return null;
        }
        JsonNode root = tryParse(response);
        if (root == null || root.path("retcode").asInt(-1) != 0) {
            return null;
        }
        JsonNode data = root.path("data");
        return data.isObject() ? data : null;
    }

    /**
     * 申请人机验证参数：返回极验的 gt 与 challenge。
     *
     * <p>必须带上「挑战上下文」四件套声明本次验证是为哪个被风控拒掉的请求解封，
     * 否则提交验证结果时米游社一律返回 -1 / 10306。<p>
     */
    public Map<String, String> createVerification(String cookie) {
        return createVerification(cookie, GameType.GENSHIN);
    }

    public Map<String, String> createVerification(String cookie, String game) {
        String query = "is_high=true";
        String url = properties.getRecordBase() + CARD_API + "/createVerification?" + query;
        // 挑战上下文必须与 create 一致：verify 少了它会被判「验证已失效或未通过」
        Map<String, String> extra = challengeHeaders(game);
        lastChallengeHeaders = extra;
        JsonNode root = exchangeWithMode(HttpMethod.GET, url, query, null, cookie,
                game, WEB_REFERER, null, extra);
        ensureOk(root);
        JsonNode data = root.path("data");
        Map<String, String> result = new LinkedHashMap<>();
        result.put("gt", data.path("gt").asText(""));
        result.put("challenge", data.path("challenge").asText(""));
        return result;
    }

    /** 人机验证的挑战上下文：create 与 verify 两步必须完全一致 */
    private Map<String, String> challengeHeaders(String game) {
        Map<String, String> headers = new LinkedHashMap<>();
        headers.put("x-rpc-challenge_game", CHALLENGE_GAME);
        headers.put("x-rpc-challenge_path", riskPath(game));
        headers.put("x-rpc-challenge_trace", lastRiskTrace);
        headers.put("x-rpc-page", CHALLENGE_PAGE);
        return headers;
    }

    /** 是否已经记录到被风控拒掉的请求（用于验证前先制造一次真实的 5003 上下文） */
    public boolean hasRiskContext() {
        return lastRiskPath != null && !lastRiskPath.isEmpty();
    }

    /** 被风控拒掉的请求路径，没有记录时退回便笺路径 */
    public String riskPath(String game) {
        String path = lastRiskPath;
        return path == null || path.isEmpty() ? challengePath(game) : path;
    }

    public String riskTrace() {
        return lastRiskTrace == null ? "" : lastRiskTrace;
    }

    /**
     * 提交极验结果，返回后续请求要带的 x-rpc-challenge。
     *
     * <p>极验的 validate 只能用一次（重复提交必然被判失效），所以这里只提交一次，
     * 失败直接抛给前端重新申请验证，不再自行重试。</p>
     */
    public String verifyVerification(String cookie, String challenge, String validate, String seccode) {
        String cleanChallenge = challenge == null ? "" : challenge.trim();
        String cleanValidate = validate == null ? "" : validate.trim();
        // 极验 v3 的 seccode 约定为 "validate|jordan"，组件没给时按约定补上
        String code = seccode == null ? "" : seccode.trim();
        if (code.isEmpty()) {
            code = cleanValidate + "|jordan";
        } else if (code.indexOf('|') < 0) {
            code = code + "|jordan";
        }
        ObjectNode body = objectMapper.createObjectNode();
        body.put("geetest_challenge", cleanChallenge);
        body.put("geetest_validate", cleanValidate);
        body.put("geetest_seccode", code);
        String json;
        try {
            json = objectMapper.writeValueAsString(body);
        } catch (Exception e) {
            throw new BusinessException(500, "生成验证请求失败");
        }
        String url = properties.getRecordBase() + CARD_API + "/verifyVerification";
        // 与 create 完全相同的挑战上下文，缺了会被判「验证未通过」
        JsonNode root = exchangeWithMode(HttpMethod.POST, url, "", json, cookie,
                GameType.GENSHIN, WEB_REFERER, null, lastChallengeHeaders);
        int retcode = root.path("retcode").asInt(-1);
        if (retcode != 0) {
            throw new MihoyoApiException(retcode, root.path("message").asText(""));
        }
        return root.path("data").path("challenge").asText("");
    }

    /**
     * 获取原神成就完成状态。官方只返回完成情况，名称与描述由前端图鉴补全。
     */
    public JsonNode achievements(String uid, String server, String cookie) {
        return achievements(uid, server, cookie, null);
    }

    public JsonNode achievements(String uid, String server, String cookie, String challenge) {
        // 成就接口是 POST /api/achievement（GET /api/achievements 已下线，会 404）
        ObjectNode body = objectMapper.createObjectNode();
        body.put("role_id", uid);
        body.put("server", server);
        String url = properties.getRecordBase()
                + "/game_record/app/genshin/api/achievement";
        JsonNode root = recordRequest(HttpMethod.POST, url, "", toJson(body), cookie,
                GameType.GENSHIN, challenge);
        ensureOk(root);
        return root.path("data");
    }

    /**
     * 星穹铁道成就：GET /game_record/app/hkrpg/api/achievement_info。
     */
    public JsonNode starRailAchievements(String uid, String server, String cookie, String challenge) {
        String query = "role_id=" + uid + "&server=" + server;
        String url = properties.getRecordBase()
                + "/game_record/app/hkrpg/api/achievement_info?" + query;
        JsonNode root = recordRequest(HttpMethod.GET, url, query, null, cookie,
                GameType.STAR_RAIL, challenge);
        ensureOk(root);
        return root.path("data");
    }

    /**
     * 星穹铁道逐条成就：GET /event/rpgcultivate/achievement/list（米游社成就 / 养成工具页使用的接口）。
     *
     * <p>与战绩的 achievement_info 只给系列进度不同，这里返回
     * <code>achievement_list[{id, title, finished, ...}]</code> 每条成就的完成状态，
     * 以及 <code>achievement_series_list</code> 系列进度。接口走 act 域名，不需要 DS；
     * 需要 <code>e_hkrpg_token</code>，绑定 Cookie 里没有时先用 badge 登录换一个。</p>
     */
    public JsonNode starRailAchievementDetails(String uid, String server, String cookie) {
        String query = "show_hide=true&need_all=true&page_size=10000";
        String url = properties.getSignBase() + "/event/rpgcultivate/achievement/list?" + query;
        String activityCookie = cookie;
        if (cookieValue(cookie, "e_hkrpg_token").isEmpty()) {
            activityCookie = appendBadgeLogin(uid, server, cookie);
        }
        JsonNode root = actRequest(url, activityCookie);
        if (root.path("retcode").asInt(0) == -100) {
            // 旧 token 失效：去掉 e_hkrpg_token / e_lrsag 后重新换一个再试一次
            String refreshed = appendBadgeLogin(uid, server, stripActivityTokens(cookie));
            if (!cookieValue(refreshed, "e_hkrpg_token").isEmpty()) {
                root = actRequest(url, refreshed);
            }
        }
        ensureOk(root);
        return root.path("data");
    }

    /** 换 badge token 后拼到 Cookie 末尾；换不到时原样返回 */
    private String appendBadgeLogin(String uid, String server, String cookie) {
        String extra = badgeLogin(uid, server, cookie);
        return extra.isEmpty() ? cookie : cookie + "; " + extra;
    }

    /** 去掉 Cookie 里可能过期的活动 token */
    private static String stripActivityTokens(String cookie) {
        StringBuilder builder = new StringBuilder();
        for (String part : cookie.split(";")) {
            String trimmed = part.trim();
            if (trimmed.isEmpty() || trimmed.startsWith("e_hkrpg_token=") || trimmed.startsWith("e_lrsag=")) {
                continue;
            }
            builder.append(trimmed).append("; ");
        }
        return builder.toString();
    }

    /**
     * 用登录 Cookie 换活动域 token（badge 登录），返回 <code>e_hkrpg_token=...</code> Cookie 片段。
     *
     * <p>badge 登录禁止携带 <code>x-rpc-device_id</code>，国服需要 DS；失败时返回空串，
     * 由调用方退回战绩接口。</p>
     */
    private String badgeLogin(String uid, String server, String cookie) {
        ObjectNode body = objectMapper.createObjectNode();
        body.put("game_biz", "hkrpg_cn");
        body.put("lang", "zh-cn");
        body.put("region", server);
        body.put("uid", uid);
        String payload = toJson(body);
        String url = properties.getSignBase() + "/common/badge/v1/login/account";
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.setAccept(Collections.singletonList(MediaType.APPLICATION_JSON));
        headers.set("Cookie", cookie);
        headers.set("User-Agent", properties.getUserAgent());
        headers.set("DS", ds("", payload));
        headers.set("x-rpc-app_version", properties.getAppVersion());
        headers.set("x-rpc-client_type", String.valueOf(properties.getClientType()));
        headers.set("x-rpc-lang", "zh-cn");
        headers.set("x-rpc-language", "zh-cn");
        try {
            ResponseEntity<String> result = restTemplate.exchange(java.net.URI.create(url), HttpMethod.POST,
                    new HttpEntity<>(payload, headers), String.class);
            JsonNode root = tryParse(result.getBody());
            if (root == null || root.path("retcode").asInt(-1) != 0) {
                return "";
            }
            String token = responseCookie(result.getHeaders(), "e_hkrpg_token");
            if (token.isEmpty()) {
                return "";
            }
            String risk = responseCookie(result.getHeaders(), "e_lrsag");
            return "e_hkrpg_token=" + token + (risk.isEmpty() ? "" : "; e_lrsag=" + risk);
        } catch (Exception e) {
            return "";
        }
    }

    /** 从响应的 Set-Cookie 里取出指定 Cookie 的值 */
    private static String responseCookie(HttpHeaders headers, String name) {
        for (String header : headers.getOrDefault("Set-Cookie", Collections.emptyList())) {
            for (String part : header.split(";")) {
                String trimmed = part.trim();
                if (trimmed.startsWith(name + "=")) {
                    return trimmed.substring(name.length() + 1);
                }
            }
        }
        return "";
    }

    /**
     * 角色概览 index：stats.achievement_number 是官方统计的已完成成就数。
     */
    public JsonNode playerIndex(String game, String uid, String server, String cookie, String challenge) {
        String query = "role_id=" + uid + "&server=" + server;
        String path = GameType.isStarRail(game)
                ? "/game_record/app/hkrpg/api/index"
                : "/game_record/app/genshin/api/index";
        String url = properties.getRecordBase() + path + "?" + query;
        JsonNode root = recordRequest(HttpMethod.GET, url, query, null, cookie, game, challenge);
        ensureOk(root);
        return root.path("data");
    }

    /**
     * 已拥有角色列表。官方接口要求 POST，body 传 role_id 与 server。
     */
    public JsonNode characterList(String uid, String server, String cookie) {
        return characterList(uid, server, cookie, null);
    }

    public JsonNode characterList(String uid, String server, String cookie, String challenge) {
        ObjectNode body = objectMapper.createObjectNode();
        body.put("role_id", uid);
        body.put("server", server);
        String url = properties.getRecordBase() + "/game_record/app/genshin/api/character/list";
        JsonNode root = recordRequest(HttpMethod.POST, url, "", toJson(body), cookie,
                GameType.GENSHIN, challenge);
        ensureOk(root);
        return root.path("data");
    }

    /**
     * 星穹铁道已拥有角色：GET /game_record/app/hkrpg/api/avatar/info。
     *
     * <p>need_wiki=true 时才返回角色名、星级与已装备光锥（equip），
     * 与收藏同步需要的光锥精炼口径一致。</p>
     */
    public JsonNode starRailCharacters(String uid, String server, String cookie, String challenge) {
        String query = "need_wiki=true&role_id=" + uid + "&server=" + server;
        String url = properties.getRecordBase() + "/game_record/app/hkrpg/api/avatar/info?" + query;
        JsonNode root = recordRequest(HttpMethod.GET, url, query, null, cookie,
                GameType.STAR_RAIL, challenge);
        ensureOk(root);
        return root.path("data");
    }

    /**
     * 单个角色详情：面板属性、武器、已装备圣遗物与技能。
     */
    public JsonNode characterDetail(String uid, String server, String cookie, long avatarId) {
        return characterDetail(uid, server, cookie, avatarId, null);
    }

    public JsonNode characterDetail(String uid, String server, String cookie, long avatarId,
                                    String challenge) {
        ObjectNode body = objectMapper.createObjectNode();
        body.put("role_id", uid);
        body.put("server", server);
        body.putArray("character_ids").add(avatarId);
        String url = properties.getRecordBase() + "/game_record/app/genshin/api/character/detail";
        JsonNode root = recordRequest(HttpMethod.POST, url, "", toJson(body), cookie,
                GameType.GENSHIN, challenge);
        ensureOk(root);
        return root.path("data");
    }

    private String toJson(JsonNode body) {
        try {
            return objectMapper.writeValueAsString(body);
        } catch (Exception e) {
            throw new BusinessException(500, "生成请求失败");
        }
    }

    /**
     * 执行每日签到。已签到按成功处理，避免自动任务反复报错。
     */
    public SignResult signIn(String game, String uid, String server, String cookie) {
        String actId = GameType.isStarRail(game)
                ? properties.getStarrailActId()
                : properties.getGenshinActId();
        ObjectNode bodyNode = objectMapper.createObjectNode();
        bodyNode.put("act_id", actId);
        bodyNode.put("uid", uid);
        bodyNode.put("region", server);
        bodyNode.put("lang", "zh-cn");
        String body;
        try {
            body = objectMapper.writeValueAsString(bodyNode);
        } catch (Exception e) {
            throw new BusinessException(500, "生成签到请求失败");
        }
        // 星穹铁道签到走独立路径 /event/luna/hkrpg/sign（原神是 /event/luna/sign）
        String url = properties.getSignBase()
                + (GameType.isStarRail(game) ? "/event/luna/hkrpg/sign" : "/event/luna/sign");
        JsonNode root = exchangeSign(url, body, cookie, game);
        int retcode = root.path("retcode").asInt(-1);
        String message = root.path("message").asText("");
        JsonNode data = root.path("data");
        String gt = data.path("gt").asText("");
        if (!gt.isEmpty()) {
            throw new MihoyoApiException(1034, "米游社要求人机验证，请稍后再试");
        }
        if (retcode == -5003 || message.contains("已签到") || message.contains("已经签到")) {
            return new SignResult(true, "今天已经签到过了", "");
        }
        if (retcode != 0) {
            throw new MihoyoApiException(retcode, message);
        }
        int success = data.path("success").asInt(1);
        if (success == 0) {
            return new SignResult(true, "今天已经签到过了", "");
        }
        String reward = data.path("reward_name").asText("");
        String text = "签到成功" + (reward.isEmpty() ? "" : "，获得 " + reward);
        return new SignResult(false, text, reward);
    }

    /**
     * 同步养成背包：先取角色技能组 ID，再请求官方批量计算接口。
     */
    public InventorySyncVO syncInventory(String uid, String region, String cookie, InventorySyncRequest plan) {
        if (plan == null || plan.getAvatarId() == null || plan.getAvatarId() <= 0) {
            throw new BusinessException("缺少角色 ID，无法同步背包");
        }
        int avatarCurrent = clamp(plan.getAvatarLevelCurrent(), 1, 90, 1);
        int avatarTarget = clamp(plan.getAvatarLevelTarget(), avatarCurrent, 90, 90);
        int talentTarget = clamp(plan.getTalentTarget(), 1, 10, 10);
        int weaponCurrent = clamp(plan.getWeaponLevelCurrent(), 1, 90, 1);
        int weaponTarget = clamp(plan.getWeaponLevelTarget(), weaponCurrent, 90, 90);

        String detailQuery = "avatar_id=" + plan.getAvatarId() + "&uid=" + uid + "&region=" + region;
        String detailUrl = properties.getSignBase()
                + "/event/e20200928calculate/v1/sync/avatar/detail?" + detailQuery;
        JsonNode detailRoot = exchange(HttpMethod.GET, detailUrl, detailQuery, null, cookie,
                GameType.GENSHIN, WEB_REFERER);
        ensureOk(detailRoot);
        JsonNode detail = detailRoot.path("data");

        ObjectNode bodyNode = objectMapper.createObjectNode();
        ArrayNode items = bodyNode.putArray("items");
        ObjectNode item = items.addObject();
        item.put("avatar_id", plan.getAvatarId());
        item.put("avatar_level_current", avatarCurrent);
        item.put("avatar_level_target", avatarTarget);
        item.put("element_attr_id", elementAttributeId(plan.getElement()));
        item.put("avatar_promote_level", promoteLevel(avatarCurrent));
        item.put("from_user_sync", true);

        ArrayNode skillList = item.putArray("skill_list");
        int skillCount = 0;
        for (JsonNode skill : detail.path("skill_list")) {
            if (skillCount >= 3) {
                break;
            }
            long groupId = skill.path("group_id").asLong(0);
            if (groupId <= 0) {
                continue;
            }
            int current = Math.max(1, skill.path("level_current").asInt(1));
            ObjectNode target = skillList.addObject();
            target.put("id", groupId);
            target.put("level_current", current);
            target.put("level_target", Math.max(current, talentTarget));
            skillCount++;
        }

        if (plan.getWeaponId() != null && plan.getWeaponId() > 0) {
            ObjectNode weapon = item.putObject("weapon");
            weapon.put("id", plan.getWeaponId());
            weapon.put("level_current", weaponCurrent);
            weapon.put("level_target", weaponTarget);
        }

        bodyNode.put("region", region);
        bodyNode.put("uid", uid);
        String body;
        try {
            body = objectMapper.writeValueAsString(bodyNode);
        } catch (Exception e) {
            throw new BusinessException(500, "生成同步请求失败");
        }

        String computeUrl = properties.getSignBase()
                + "/event/e20200928calculate/v3/batch_compute";
        JsonNode root = exchange(HttpMethod.POST, computeUrl, null, body, cookie,
                GameType.GENSHIN, WEB_REFERER);
        ensureOk(root);
        return parseInventory(root.path("data"));
    }

    private InventorySyncVO parseInventory(JsonNode data) {
        Map<String, Integer> owned = new LinkedHashMap<>();
        Map<String, Integer> lack = new LinkedHashMap<>();
        Map<String, InventorySyncVO.Material> materials = new LinkedHashMap<>();
        collectItems(data.path("available_material"), owned, lack, materials);
        collectItems(data.path("overall_consume"), owned, lack, materials);
        for (JsonNode item : data.path("items")) {
            collectItems(item.path("avatar_consume"), owned, lack, materials);
            collectItems(item.path("avatar_skill_consume"), owned, lack, materials);
            collectItems(item.path("weapon_consume"), owned, lack, materials);
            for (JsonNode skill : item.path("skills_consume")) {
                collectItems(skill.path("consume_list"), owned, lack, materials);
            }
        }
        InventorySyncVO result = new InventorySyncVO();
        result.setOwned(owned);
        result.setLack(lack);
        result.setMaterials(new ArrayList<>(materials.values()));
        result.setSyncedAt(System.currentTimeMillis());
        return result;
    }

    private void collectItems(JsonNode array, Map<String, Integer> owned, Map<String, Integer> lack,
                              Map<String, InventorySyncVO.Material> materials) {
        if (array == null || !array.isArray()) {
            return;
        }
        for (JsonNode node : array) {
            String id = node.path("id").asText("");
            if (id.isEmpty()) {
                continue;
            }
            int num = node.path("num").asInt(0);
            int lackNum = node.path("lack_num").asInt(0);
            String name = node.path("name").asText("");
            int level = node.path("level").asInt(0);
            owned.merge(id, num, Math::max);
            lack.merge(id, lackNum, Math::max);
            InventorySyncVO.Material material = materials.get(id);
            if (material == null) {
                material = new InventorySyncVO.Material();
                material.setId(id);
                materials.put(id, material);
            }
            if (!name.isEmpty()) {
                material.setName(name);
            }
            material.setNum(owned.get(id));
            material.setLackNum(lack.get(id));
            material.setLevel(level);
        }
    }

    private int elementAttributeId(String element) {
        String value = element == null ? "" : element.trim().toLowerCase();
        switch (value) {
            case "fire":
            case "pyro":
                return 1;
            case "wind":
            case "anemo":
                return 2;
            case "rock":
            case "geo":
                return 3;
            case "grass":
            case "dendro":
                return 4;
            case "electric":
            case "electro":
                return 5;
            case "water":
            case "hydro":
                return 6;
            case "ice":
            case "cryo":
                return 7;
            default:
                return 0;
        }
    }

    private int promoteLevel(int level) {
        if (level >= 80) {
            return 6;
        }
        if (level >= 70) {
            return 5;
        }
        if (level >= 60) {
            return 4;
        }
        if (level >= 50) {
            return 3;
        }
        if (level >= 40) {
            return 2;
        }
        if (level >= 20) {
            return 1;
        }
        return 0;
    }

    private int clamp(int value, int min, int max, int fallback) {
        int current = value <= 0 ? fallback : value;
        return Math.max(min, Math.min(max, current));
    }

    /** 挑战声明的目标接口：按游戏区分，星铁的便笺路径不同 */
    private static String challengePath(String game) {
        return GameType.isStarRail(game) ? CHALLENGE_PATH_STARRAIL : CHALLENGE_PATH;
    }

    private void ensureOk(JsonNode root) {
        int retcode = root.path("retcode").asInt(-1);
        if (retcode != 0) {
            throw new MihoyoApiException(retcode, root.path("message").asText(""));
        }
    }

    private JsonNode exchange(HttpMethod method, String url, String query, String body,
                              String cookie, String game, String referer) {
        return exchangeWithMode(method, url, query, body, cookie, game, referer, null, null);
    }

    private JsonNode exchange(HttpMethod method, String url, String query, String body,
                              String cookie, String game, String referer,
                              String challenge, boolean ignored) {
        return exchangeWithMode(method, url, query, body, cookie, game, referer, challenge, null);
    }

    /**
     * 通用请求。extra 为额外请求头（人机验证的挑战上下文四件套），业务请求传 null。
     */
    private JsonNode exchangeWithMode(HttpMethod method, String url, String query, String body,
                                      String cookie, String game, String referer,
                                      String challenge, Map<String, String> extra) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.setAccept(Collections.singletonList(MediaType.APPLICATION_JSON));
        headers.set("Cookie", cookie);
        headers.set("User-Agent", DESKTOP_USER_AGENT);
        headers.set("Referer", referer);
        headers.set("Origin", "https://webstatic.mihoyo.com");
        headers.set("DS", ds(query, body));
        headers.set("x-rpc-app_version", properties.getAppVersion());
        headers.set("x-rpc-client_type", String.valueOf(properties.getClientType()));
        // 设备 ID 必须稳定：每次请求都换 UUID 会被米游社判定为异常环境（5003）
        headers.set("x-rpc-device_id", deviceId(cookie));
        // 设备指纹按官方 getFp 注册，缺失时降级为不带（风控会明显变严）
        String deviceFp = deviceFp(cookie);
        if (deviceFp != null && !deviceFp.isEmpty()) {
            headers.set("x-rpc-device_fp", deviceFp);
        }
        headers.set("x-rpc-platform", "4");
        headers.set("x-rpc-channel", "miyousheluodi");
        if (extra != null) {
            for (Map.Entry<String, String> entry : extra.entrySet()) {
                headers.set(entry.getKey(), entry.getValue() == null ? "" : entry.getValue());
            }
        }
        if (challenge != null && !challenge.isEmpty()) {
            // 验证通过后所有业务请求都带这一个头，不再带 challenge_path 等上下文头
            headers.set("x-rpc-challenge", challenge);
        }

        HttpEntity<String> entity = new HttpEntity<>(body, headers);
        String response;
        HttpHeaders responseHeaders;
        try {
            ResponseEntity<String> result = restTemplate.exchange(
                    java.net.URI.create(url), method, entity, String.class);
            response = result.getBody();
            responseHeaders = result.getHeaders();
        } catch (RestClientResponseException e) {
            // 米游社在 HTTP 4xx/5xx 时也会返回 JSON，尽量解析出 retcode
            String errorBody = e.getResponseBodyAsString();
            JsonNode parsed = tryParse(errorBody);
            if (parsed != null && parsed.has("retcode")) {
                rememberRisk(parsed, e.getResponseHeaders(), url);
                return parsed;
            }
            throw new BusinessException(502, "米游社接口请求失败（HTTP " + e.getRawStatusCode() + "）");
        } catch (ResourceAccessException e) {
            throw new BusinessException(502, "无法连接米游社接口，请检查网络或代理设置");
        } catch (Exception e) {
            throw new BusinessException(502, "调用米游社接口失败：" + e.getMessage());
        }

        JsonNode parsed = tryParse(response);
        if (parsed == null) {
            throw new BusinessException(502, "米游社接口返回了无法解析的内容，请稍后再试");
        }
        rememberRisk(parsed, responseHeaders, url);
        return parsed;
    }

    /**
     * 带 stoken 的账号优先尝试 App 通道：网页接口被风控（5003 / 1034）时，
     * App 通道通常不需要人机验证。App 通道不可用或没有 stoken 时返回网页通道的原始结果。
     */
    private JsonNode recordRequest(HttpMethod method, String url, String query, String body,
                                   String cookie, String game, String challenge) {
        JsonNode root = exchangeWithMode(method, url, query, body, cookie, game,
                WEB_REFERER, challenge, null);
        if (!isRiskCode(root.path("retcode").asInt(0)) || cookieValue(cookie, "stoken").isEmpty()) {
            return root;
        }
        JsonNode appRoot = exchangeApp(method, url, query, body, cookie, challenge);
        if (appRoot != null && appRoot.path("retcode").asInt(-1) == 0) {
            return appRoot;
        }
        return root;
    }

    private static boolean isRiskCode(int code) {
        return code == 5003 || code == 1034 || code == 10035 || code == 10041;
    }

    /**
     * act 活动域请求：不带 DS，使用活动页的 Origin / Referer。
     *
     * <p>成就列表（rpgcultivate）等活动接口只认登录 Cookie + 设备 ID，
     * 带上战绩接口的 DS 与 webstatic Referer 反而容易被拒。</p>
     */
    private JsonNode actRequest(String url, String cookie) {
        JsonNode root = actRequestOnce(url, cookie, true);
        // 少数活动接口带 x-rpc-device_id 会被判 -100，去掉设备 ID 再试一次
        if (root.path("retcode").asInt(0) == -100) {
            root = actRequestOnce(url, cookie, false);
        }
        return root;
    }

    private JsonNode actRequestOnce(String url, String cookie, boolean withDeviceId) {
        HttpHeaders headers = new HttpHeaders();
        headers.setAccept(Collections.singletonList(MediaType.APPLICATION_JSON));
        headers.set("Cookie", cookie);
        headers.set("User-Agent", properties.getUserAgent());
        headers.set("Referer", "https://act.mihoyo.com/");
        headers.set("Origin", "https://act.mihoyo.com");
        if (withDeviceId) {
            headers.set("x-rpc-device_id", deviceId(cookie));
        }
        headers.set("x-rpc-lang", "zh-cn");
        try {
            ResponseEntity<String> result = restTemplate.exchange(java.net.URI.create(url), HttpMethod.GET,
                    new HttpEntity<>(headers), String.class);
            JsonNode parsed = tryParse(result.getBody());
            if (parsed == null) {
                throw new BusinessException(502, "米游社接口返回了无法解析的内容，请稍后再试");
            }
            return parsed;
        } catch (RestClientResponseException e) {
            JsonNode parsed = tryParse(e.getResponseBodyAsString());
            if (parsed != null && parsed.has("retcode")) {
                return parsed;
            }
            throw new BusinessException(502, "米游社接口请求失败（HTTP " + e.getRawStatusCode() + "）");
        } catch (ResourceAccessException e) {
            throw new BusinessException(502, "无法连接米游社接口，请检查网络或代理设置");
        } catch (Exception e) {
            throw new BusinessException(502, "调用米游社接口失败：" + e.getMessage());
        }
    }

    /** App 通道请求：client_type=2 + App 盐值 + 移动端 UA */
    private JsonNode exchangeApp(HttpMethod method, String url, String query, String body,
                                 String cookie, String challenge) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.setAccept(Collections.singletonList(MediaType.APPLICATION_JSON));
        headers.set("Cookie", cookie);
        headers.set("User-Agent", MOBILE_USER_AGENT);
        headers.set("Referer", WEB_REFERER);
        headers.set("Origin", "https://webstatic.mihoyo.com");
        headers.set("DS", dsWith(APP_DS_SALT, query, body));
        headers.set("x-rpc-app_version", MOBILE_APP_VERSION);
        headers.set("x-rpc-client_type", String.valueOf(APP_CLIENT_TYPE));
        headers.set("x-rpc-device_id", deviceId(cookie));
        headers.set("x-rpc-channel", "miyousheluodi");
        headers.set("x-rpc-platform", "2");
        if (challenge != null && !challenge.isEmpty()) {
            headers.set("x-rpc-challenge", challenge);
        }
        try {
            ResponseEntity<String> result = restTemplate.exchange(java.net.URI.create(url), method,
                    new HttpEntity<>(body, headers), String.class);
            return tryParse(result.getBody());
        } catch (RestClientResponseException e) {
            return tryParse(e.getResponseBodyAsString());
        } catch (Exception e) {
            return null;
        }
    }

    /**
     * 被风控拒掉时记下请求路径与 x-trace-id：人机验证要用它们声明「为哪个请求解封」。
     */
    private void rememberRisk(JsonNode root, HttpHeaders responseHeaders, String url) {
        int retcode = root.path("retcode").asInt(0);
        if (!isRiskCode(retcode)) {
            return;
        }
        String path = java.net.URI.create(url).getPath();
        if (path == null) {
            return;
        }
        if (path.startsWith("/game_record")) {
            path = path.substring("/game_record".length());
        }
        lastRiskPath = path;
        String trace = responseHeaders == null ? null : responseHeaders.getFirst("x-trace-id");
        lastRiskTrace = trace == null ? "" : trace;
    }

    /** 签到请求：独立盐值与请求头，与战绩接口不同 */
    private JsonNode exchangeSign(String url, String body, String cookie, String game) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.setAccept(Collections.singletonList(MediaType.APPLICATION_JSON));
        headers.set("Cookie", cookie);
        headers.set("User-Agent", SIGN_USER_AGENT);
        headers.set("Referer", SIGN_REFERER);
        headers.set("X-Requested-With", "com.mihoyo.hyperion");
        headers.set("DS", signDs());
        headers.set("x-rpc-app_version", SIGN_APP_VERSION);
        headers.set("x-rpc-client_type", String.valueOf(properties.getClientType()));
        headers.set("x-rpc-device_id", deviceId(cookie));
        headers.set("x-rpc-channel", "miyousheluodi");
        headers.set("x-rpc-platform", "1");
        headers.set("x-rpc-signgame", GameType.isStarRail(game) ? "hkrpg" : "hk4e");

        HttpEntity<String> entity = new HttpEntity<>(body, headers);
        String response;
        try {
            response = restTemplate.exchange(java.net.URI.create(url), HttpMethod.POST,
                    entity, String.class).getBody();
        } catch (RestClientResponseException e) {
            JsonNode parsed = tryParse(e.getResponseBodyAsString());
            if (parsed != null && parsed.has("retcode")) {
                return parsed;
            }
            throw new BusinessException(502, "米游社接口请求失败（HTTP " + e.getRawStatusCode() + "）");
        } catch (ResourceAccessException e) {
            throw new BusinessException(502, "无法连接米游社接口，请检查网络或代理设置");
        } catch (Exception e) {
            throw new BusinessException(502, "调用米游社接口失败：" + e.getMessage());
        }
        JsonNode parsed = tryParse(response);
        if (parsed == null) {
            throw new BusinessException(502, "米游社接口返回了无法解析的内容，请稍后再试");
        }
        return parsed;
    }

    /** 签到 DS：t,r,md5("salt=..&t=..&r=..")，r 为 6 位小写字母数字 */
    private String signDs() {
        long t = System.currentTimeMillis() / 1000;
        StringBuilder r = new StringBuilder(6);
        for (int i = 0; i < 6; i++) {
            r.append(RANDOM_CHARS[RANDOM.nextInt(RANDOM_CHARS.length)]);
        }
        return t + "," + r + "," + md5("salt=" + SIGN_DS_SALT + "&t=" + t + "&r=" + r);
    }

    private JsonNode tryParse(String text) {
        if (text == null || text.trim().isEmpty()) {
            return null;
        }
        try {
            return objectMapper.readTree(text);
        } catch (Exception e) {
            return null;
        }
    }

    /**
     * Web 端 DS 签名：md5("salt=..&t=..&r=..&b=..&q=..")，返回 "t,r,sign"。
     * r 为 6 位数字，q 为按参数名排序后的查询串；排序或格式不对容易被判风控（5003 / 1034）。
     */
    private String ds(String query, String body) {
        return dsWith(properties.getSalt(), query, body);
    }

    private String dsWith(String salt, String query, String body) {
        long t = System.currentTimeMillis() / 1000;
        String r = String.valueOf(100001 + RANDOM.nextInt(100000));
        String raw = "salt=" + salt
                + "&t=" + t
                + "&r=" + r
                + "&b=" + (body == null ? "" : body)
                + "&q=" + sortedQuery(query);
        return t + "," + r + "," + md5(raw);
    }

    /** 组件接口 DS：与 Web 端同一盐值，签名不需要 body（用移动端盐值会返回 -10001 invalid request） */
    private String widgetDs(String query) {
        long t = System.currentTimeMillis() / 1000;
        String r = String.valueOf(100001 + RANDOM.nextInt(100000));
        String raw = "salt=" + properties.getSalt()
                + "&t=" + t
                + "&r=" + r
                + "&b="
                + "&q=" + sortedQuery(query);
        return t + "," + r + "," + md5(raw);
    }

    /** 组件接口只认 stoken / mid / stuid，从完整 Cookie 中挑出来 */
    private static String widgetCookie(String cookie) {
        String stoken = cookieValue(cookie, "stoken");
        if (stoken.isEmpty()) {
            return "";
        }
        String mid = cookieValue(cookie, "mid");
        if (mid.isEmpty()) {
            mid = cookieValue(cookie, "account_mid_v2");
        }
        if (mid.isEmpty()) {
            mid = cookieValue(cookie, "ltmid_v2");
        }
        String stuid = cookieValue(cookie, "stuid");
        if (stuid.isEmpty()) {
            stuid = cookieValue(cookie, "account_id");
        }
        if (stuid.isEmpty()) {
            stuid = cookieValue(cookie, "ltuid_v2");
        }
        StringBuilder sb = new StringBuilder("stoken=").append(stoken);
        if (!mid.isEmpty()) {
            sb.append(";mid=").append(mid);
        }
        if (!stuid.isEmpty()) {
            sb.append(";stuid=").append(stuid);
        }
        return sb.toString();
    }

    private static String sortedQuery(String query) {
        if (query == null || query.isEmpty()) {
            return "";
        }
        String[] parts = query.split("&");
        java.util.Arrays.sort(parts);
        return String.join("&", parts);
    }

    private static String md5(String text) {
        try {
            byte[] digest = MessageDigest.getInstance("MD5")
                    .digest(text.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(digest.length * 2);
            for (byte value : digest) {
                sb.append(Character.forDigit((value >> 4) & 0x0f, 16));
                sb.append(Character.forDigit(value & 0x0f, 16));
            }
            return sb.toString();
        } catch (Exception e) {
            throw new BusinessException(500, "米游社签名计算失败");
        }
    }

    /** 取 Cookie 里的某个键值，找不到返回空串 */
    private static String cookieValue(String cookie, String key) {
        if (cookie == null || cookie.isEmpty()) {
            return "";
        }
        for (String part : cookie.split(";")) {
            int eq = part.indexOf('=');
            if (eq <= 0) {
                continue;
            }
            if (part.substring(0, eq).trim().equalsIgnoreCase(key)) {
                return part.substring(eq + 1).trim();
            }
        }
        return "";
    }

    /** 设备指纹：优先用 Cookie 里现成的 DEVICEFP，否则调官方 getFp 生成并缓存 */
    private String deviceFp(String cookie) {
        String existing = cookieValue(cookie, "DEVICEFP");
        if (!existing.isEmpty()) {
            return existing;
        }
        String account = cookieValue(cookie, "ltuid_v2");
        if (account.isEmpty()) {
            account = cookieValue(cookie, "ltuid");
        }
        if (account.isEmpty()) {
            account = cookieValue(cookie, "account_id");
        }
        if (account.isEmpty()) {
            account = cookieValue(cookie, "stuid");
        }
        String key = account.isEmpty() ? deviceId(cookie) : account;
        String cached = deviceFpCache.get(key);
        if (cached != null) {
            return cached;
        }
        String fetched = requestDeviceFp(deviceId(cookie));
        deviceFpCache.put(key, fetched == null ? "" : fetched);
        return fetched == null ? "" : fetched;
    }

    /** 调官方 getFp 换取 device_fp，失败返回 null（不影响主流程） */
    private String requestDeviceFp(String bbsDeviceId) {
        String deviceUuid = bbsDeviceId.toUpperCase();
        ObjectNode body = objectMapper.createObjectNode();
        body.put("seed_id", randomHex(16));
        body.put("device_id", deviceUuid);
        // 注册口径固定 platform=1（请求头里用 x-rpc-platform=4，两者不冲突）
        body.put("platform", "1");
        body.put("seed_time", String.valueOf(System.currentTimeMillis()));
        body.put("ext_fields", iosExtFields(deviceUuid));
        body.put("app_name", "bbs_cn");
        body.put("device_fp", "38d7ee834d1e9");
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.setAccept(Collections.singletonList(MediaType.APPLICATION_JSON));
        headers.set("Referer", "https://act.mihoyo.com/");
        headers.set("User-Agent", DESKTOP_USER_AGENT);
        try {
            ResponseEntity<String> response = restTemplate.exchange(DEVICE_FP_URL,
                    HttpMethod.POST, new HttpEntity<>(body.toString(), headers), String.class);
            JsonNode root = tryParse(response.getBody());
            if (root == null || root.path("retcode").asInt(-1) != 0) {
                return null;
            }
            // 只有 retcode=0 不够：FP 服务还可能返回 data.code=403
            JsonNode data = root.path("data");
            if (data.path("code").asInt(0) != 200) {
                return null;
            }
            String fp = data.path("device_fp").asText("");
            return fp.matches("[a-zA-Z0-9]{6,100}") ? fp : null;
        } catch (Exception e) {
            return null;
        }
    }

    /** getFp 的 ext_fields 模板：固定的一套兼容参数（不是本机真实硬件读数） */
    private String iosExtFields(String deviceUuid) {
        ObjectNode ext = objectMapper.createObjectNode();
        ext.put("proxyStatus", "0");
        ext.put("accelerometer", "-0.159515x-0.830887x-0.682495");
        ext.put("ramCapacity", "3746");
        ext.put("IDFV", deviceUuid);
        ext.put("gyroscope", "-0.191951x-0.112927x0.632637");
        ext.put("isJailBreak", "0");
        ext.put("model", "iPhone12,5");
        ext.put("ramRemain", "115");
        ext.put("chargeStatus", "1");
        ext.put("networkType", "WIFI");
        ext.put("vendor", "--");
        ext.put("osVersion", "17.0.2");
        ext.put("batteryStatus", "50");
        ext.put("screenSize", "414×896");
        ext.put("cpuCores", "6");
        ext.put("appMemory", "55");
        ext.put("romCapacity", "488153");
        ext.put("romRemain", "157348");
        ext.put("cpuType", "CPU_TYPE_ARM64");
        ext.put("magnetometer", "-84.426331x-89.708435x-37.117889");
        try {
            return objectMapper.writeValueAsString(ext);
        } catch (Exception e) {
            return "{}";
        }
    }

    private static String randomHex(int length) {
        StringBuilder sb = new StringBuilder(length);
        for (int i = 0; i < length; i++) {
            sb.append(Character.forDigit(RANDOM.nextInt(16), 16));
        }
        return sb.toString();
    }

    /** 模拟一台常见安卓手机的设备参数，供 getFp 生成指纹 */
    private ObjectNode androidExtFields() {
        ObjectNode ext = objectMapper.createObjectNode();
        ext.put("proxyStatus", 0);
        ext.put("isRoot", 0);
        ext.put("romCapacity", "512");
        ext.put("deviceName", "2211133C");
        ext.put("productName", "fuxi");
        ext.put("romRemain", "512");
        ext.put("screenSize", "1440x3200");
        ext.put("isTablet", 0);
        ext.put("model", "2211133C");
        ext.put("brand", "XiaoMi");
        ext.put("hardware", "qcom");
        ext.put("deviceType", "2211133C");
        ext.put("devId", "REL");
        ext.put("serialNumber", "unknown");
        ext.put("sdCapacity", 512215);
        ext.put("buildTime", "1693626947000");
        ext.put("buildUser", "android-build");
        ext.put("simState", 5);
        ext.put("ramRemain", "239814");
        ext.put("appUpdateTimeDiff", 1702604034482L);
        ext.put("deviceInfo",
                "XiaoMi/fuxi/2211133C:13/SKQ1.221119.001/T.118e6c7-5aa23-73911:user/release-keys");
        ext.put("buildType", "user");
        ext.put("sdkVersion", "33");
        ext.put("isMockLocation", 0);
        ext.put("cpuType", "arm64-v8a");
        ext.put("ringMode", 2);
        ext.put("chargeStatus", 1);
        ext.put("manufacturer", "XiaoMi");
        ext.put("emulatorStatus", 0);
        ext.put("osVersion", "13");
        ext.put("accelerometer", "1.4883357x7.1712894x6.2847486");
        ext.put("buildTags", "release-keys");
        ext.put("packageName", "com.mihoyo.hyperion");
        ext.put("networkType", "WiFi");
        ext.put("ramCapacity", "469679");
        ext.put("display", "fuxi_13.1.0.181(CN01)");
        ext.put("appInstallTimeDiff", 1688455751496L);
        ext.put("packageVersion", "2.95.1");
        ext.put("batteryStatus", 100);
        ext.put("board", "taro");
        return ext;
    }

    /** 设备 ID：优先沿用 Cookie 里的 _MHYUUID，否则按账号生成固定 UUID */
    private static String deviceId(String cookie) {
        String uuid = cookieValue(cookie, "_MHYUUID");
        if (!uuid.isEmpty()) {
            return uuid;
        }
        String account = cookieValue(cookie, "ltuid_v2");
        if (account.isEmpty()) {
            account = cookieValue(cookie, "ltuid");
        }
        if (account.isEmpty()) {
            account = cookieValue(cookie, "account_id");
        }
        if (account.isEmpty()) {
            account = cookieValue(cookie, "stuid");
        }
        String seed = account.isEmpty() ? cookie : account;
        return UUID.nameUUIDFromBytes(("southair-mihoyo-" + seed).getBytes(StandardCharsets.UTF_8))
                .toString();
    }

    /**
     * 签到结果。
     */
    public static class SignResult {

        private final boolean alreadySigned;
        private final String message;
        private final String rewardName;

        public SignResult(boolean alreadySigned, String message, String rewardName) {
            this.alreadySigned = alreadySigned;
            this.message = message;
            this.rewardName = rewardName;
        }

        public boolean isAlreadySigned() {
            return alreadySigned;
        }

        public String getMessage() {
            return message;
        }

        public String getRewardName() {
            return rewardName;
        }
    }
}
