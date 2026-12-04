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
    private static final SecureRandom RANDOM = new SecureRandom();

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
        String query = "server=" + server + "&role_id=" + uid;
        String path = GameType.isStarRail(game)
                ? "/game_record/app/hkrpg/api/note"
                : "/game_record/app/genshin/api/dailyNote";
        String url = properties.getRecordBase() + path + "?" + query;
        JsonNode root = exchange(HttpMethod.GET, url, query, null, cookie, game, WEB_REFERER);
        ensureOk(root);
        return root.path("data");
    }

    /**
     * 获取原神成就完成状态。官方只返回完成情况，名称与描述由前端图鉴补全。
     */
    public JsonNode achievements(String uid, String server, String cookie) {
        String query = "role_id=" + uid + "&server=" + server;
        String url = properties.getRecordBase()
                + "/game_record/app/genshin/api/achievements?" + query;
        JsonNode root = exchange(HttpMethod.GET, url, query, null, cookie,
                GameType.GENSHIN, WEB_REFERER);
        ensureOk(root);
        return root.path("data");
    }

    /**
     * 已拥有角色列表。
     */
    public JsonNode characterList(String uid, String server, String cookie) {
        String query = "server=" + server + "&role_id=" + uid;
        String url = properties.getRecordBase()
                + "/game_record/app/genshin/api/character/list?" + query;
        JsonNode root = exchange(HttpMethod.GET, url, query, null, cookie,
                GameType.GENSHIN, WEB_REFERER);
        ensureOk(root);
        return root.path("data");
    }

    /**
     * 单个角色详情：面板属性、武器、已装备圣遗物与技能。
     */
    public JsonNode characterDetail(String uid, String server, String cookie, long avatarId) {
        String query = "server=" + server + "&role_id=" + uid
                + "&character_ids%5B%5D=" + avatarId;
        String url = properties.getRecordBase()
                + "/game_record/app/genshin/api/character/detail?" + query;
        JsonNode root = exchange(HttpMethod.GET, url, query, null, cookie,
                GameType.GENSHIN, WEB_REFERER);
        ensureOk(root);
        return root.path("data");
    }

    /**
     * 执行每日签到。已签到按成功处理，避免自动任务反复报错。
     */
    public SignResult signIn(String game, String cookie) {
        String actId = GameType.isStarRail(game)
                ? properties.getStarrailActId()
                : properties.getGenshinActId();
        String body = "{\"act_id\":\"" + actId + "\"}";
        String url = properties.getSignBase() + "/event/luna/sign";
        JsonNode root = exchange(HttpMethod.POST, url, null, body, cookie, game, SIGN_REFERER);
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

    private void ensureOk(JsonNode root) {
        int retcode = root.path("retcode").asInt(-1);
        if (retcode != 0) {
            throw new MihoyoApiException(retcode, root.path("message").asText(""));
        }
    }

    private JsonNode exchange(HttpMethod method, String url, String query, String body,
                              String cookie, String game, String referer) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.setAccept(Collections.singletonList(MediaType.APPLICATION_JSON));
        headers.set("Cookie", cookie);
        headers.set("User-Agent", properties.getUserAgent());
        headers.set("Referer", referer);
        headers.set("Origin", "https://webstatic.mihoyo.com");
        headers.set("DS", ds(query, body));
        headers.set("x-rpc-app_version", properties.getAppVersion());
        headers.set("x-rpc-client_type", String.valueOf(properties.getClientType()));
        // 设备 ID 必须稳定：每次请求都换 UUID 会被米游社判定为异常环境（5003）
        headers.set("x-rpc-device_id", deviceId(cookie));
        String deviceFp = cookieValue(cookie, "DEVICEFP");
        if (!deviceFp.isEmpty()) {
            headers.set("x-rpc-device_fp", deviceFp);
        }
        headers.set("x-rpc-channel", "miyoushe");
        if (body != null && url.contains("/event/luna/sign")) {
            headers.set("x-rpc-signgame", GameType.isStarRail(game) ? "hkrpg" : "genshin");
        }

        HttpEntity<String> entity = new HttpEntity<>(body, headers);
        String response;
        try {
            ResponseEntity<String> result = restTemplate.exchange(
                    java.net.URI.create(url), method, entity, String.class);
            response = result.getBody();
        } catch (RestClientResponseException e) {
            // 米游社在 HTTP 4xx/5xx 时也会返回 JSON，尽量解析出 retcode
            String errorBody = e.getResponseBodyAsString();
            JsonNode parsed = tryParse(errorBody);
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
        long t = System.currentTimeMillis() / 1000;
        String r = String.valueOf(100001 + RANDOM.nextInt(100000));
        String raw = "salt=" + properties.getSalt()
                + "&t=" + t
                + "&r=" + r
                + "&b=" + (body == null ? "" : body)
                + "&q=" + sortedQuery(query);
        return t + "," + r + "," + md5(raw);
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
