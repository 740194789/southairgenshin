package com.southair.genshin.module.mihoyo;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.southair.genshin.common.BusinessException;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.http.converter.StringHttpMessageConverter;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestTemplate;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

/**
 * 米游社 App 扫码登录。
 *
 * <p>网页登录只会下发 v2 票据，而战绩 / 便笺接口需要完整的 v1 + v2 Cookie。
 * 这里按 app 端的 passport 流程：生成二维码 → App 扫码确认 → 从响应里取 stoken →
 * 调 ma-cn-session/app/exchange 换出 ltoken / cookie_token。</p>
 */
@Service
public class MihoyoQrLoginService {

    private static final String PASSPORT = "https://passport-api.mihoyo.com";
    private static final String CREATE_QR = "/account/ma-cn-passport/app/createQRLogin";
    private static final String QUERY_QR = "/account/ma-cn-passport/app/queryQRLoginStatus";
    private static final String EXCHANGE = "/account/ma-cn-session/app/exchange";
    private static final String APP_ID = "bll8iq97cem8";
    private static final String APP_VERSION = "2.44.0";
    private static final String USER_AGENT =
            "Mozilla/5.0 (Linux; Android 12) Mobile miHoYoBBS/" + APP_VERSION;
    /** passport 换票签名固定盐值（国服） */
    private static final String PASSPORT_SALT = "JwYDpKvLj6MrMqqYU6jTKF17KNO2PXoS";
    private static final char[] RANDOM_CHARS =
            "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890".toCharArray();
    private static final SecureRandom RANDOM = new SecureRandom();

    private final ObjectMapper objectMapper;
    private final RestTemplate restTemplate;
    private final String deviceId = UUID.randomUUID().toString();
    private final String lifecycleId = UUID.randomUUID().toString();

    public MihoyoQrLoginService(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(8000);
        factory.setReadTimeout(15000);
        this.restTemplate = new RestTemplate(factory);
        this.restTemplate.getMessageConverters()
                .add(0, new StringHttpMessageConverter(StandardCharsets.UTF_8));
    }

    /** 生成登录二维码，返回二维码内容与轮询用的 ticket */
    public Map<String, Object> create() {
        JsonNode root = post(CREATE_QR, "{}");
        JsonNode data = root.path("data");
        String url = data.path("url").asText("");
        String ticket = data.path("ticket").asText("");
        if (url.isEmpty() || ticket.isEmpty()) {
            throw new BusinessException("米游社没有返回二维码，请稍后重试");
        }
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("url", url);
        result.put("ticket", ticket);
        return result;
    }

    /**
     * 查询扫码状态；确认登录后自动换出可用的 Cookie。
     *
     * @return status：Created / Scanned / Confirmed / Expired；cookie 仅在 Confirmed 时返回
     */
    public Map<String, Object> status(String ticket) {
        String body;
        try {
            body = objectMapper.writeValueAsString(Collections.singletonMap("ticket", ticket));
        } catch (Exception e) {
            throw new BusinessException(500, "生成查询请求失败");
        }
        JsonNode root = parse(send(QUERY_QR, body, null).getBody());
        int retcode = root.path("retcode").asInt(-1);
        if (retcode == -3501) {
            return result("Expired", null, "二维码已失效，请刷新后重新扫码");
        }
        if (retcode == -3505) {
            return result("Expired", null, "扫码登录已取消，请重新生成");
        }
        if (retcode != 0) {
            throw new BusinessException("米游社返回：" + root.path("message").asText());
        }
        JsonNode data = root.path("data");
        String status = data.path("status").asText("");
        if (!"Confirmed".equals(status)) {
            return result(status.isEmpty() ? "Created" : status, null, null);
        }

        String stoken = "";
        for (JsonNode token : data.path("tokens")) {
            if (token.path("token_type").asInt(0) == 1) {
                stoken = token.path("token").asText("");
                break;
            }
        }
        JsonNode userInfo = data.path("user_info");
        String aid = userInfo.path("aid").asText("");
        String mid = userInfo.path("mid").asText("");
        if (stoken.isEmpty() || aid.isEmpty() || mid.isEmpty()) {
            return result("Confirmed", null,
                    "登录成功但没拿到会话令牌，请改用「手动粘贴 Cookie」");
        }

        String ltoken = exchangeToken(2, stoken, mid);
        String cookieToken = exchangeToken(4, stoken, mid);
        if (ltoken == null || cookieToken == null) {
            return result("Confirmed", null, "换取 Cookie 失败，请稍后重试或改用手动粘贴");
        }
        return result("Confirmed", buildCookie(aid, mid, ltoken, cookieToken, stoken), null);
    }

    /* ---------------- 内部实现 ---------------- */

    private Map<String, Object> result(String status, String cookie, String message) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("status", status);
        if (cookie != null) {
            result.put("cookie", cookie);
        }
        if (message != null) {
            result.put("message", message);
        }
        return result;
    }

    /**
     * 同时写入 v1 / v2 键名，兼容只认其中一套的各个接口。
     *
     * <p>stoken / stuid 也要保留：战绩接口被风控（5003）时走的便笺组件接口只认这三个键，
     * 缺了它们就只能靠人机验证，而验证很容易失效。</p>
     */
    private String buildCookie(String aid, String mid, String ltoken, String cookieToken, String stoken) {
        return "stoken=" + stoken
                + ";stuid=" + aid
                + ";ltoken=" + ltoken
                + ";ltuid=" + aid
                + ";account_id=" + aid
                + ";cookie_token=" + cookieToken
                + ";account_mid_v2=" + mid
                + ";account_id_v2=" + aid
                + ";cookie_token_v2=" + cookieToken
                + ";ltoken_v2=" + ltoken
                + ";ltmid_v2=" + mid
                + ";ltuid_v2=" + aid;
    }

    /** 用 stoken 换票：2 = ltoken，4 = cookie_token */
    private String exchangeToken(int destType, String stoken, String mid) {
        ObjectNode body = objectMapper.createObjectNode();
        body.put("dst_token_type", destType);
        body.put("mid", mid);
        ObjectNode src = body.putObject("src_token");
        src.put("token_type", 1);
        src.put("token", stoken);
        String json;
        try {
            json = objectMapper.writeValueAsString(body);
        } catch (Exception e) {
            return null;
        }
        try {
            JsonNode root = parse(send(EXCHANGE, json, passportDs(json)).getBody());
            if (root.path("retcode").asInt(-1) != 0) {
                return null;
            }
            String token = root.path("data").path("token").path("token").asText("");
            return token.isEmpty() ? null : token;
        } catch (Exception e) {
            return null;
        }
    }

    /** passport 换票签名：t,r,md5("salt=..&t=..&r=..&b=body&q=") */
    private String passportDs(String body) {
        long t = System.currentTimeMillis() / 1000;
        StringBuilder r = new StringBuilder(6);
        for (int i = 0; i < 6; i++) {
            r.append(RANDOM_CHARS[RANDOM.nextInt(RANDOM_CHARS.length)]);
        }
        String raw = "salt=" + PASSPORT_SALT + "&t=" + t + "&r=" + r + "&b=" + body + "&q=";
        return t + "," + r + "," + md5Hex(raw);
    }

    private String md5Hex(String text) {
        try {
            MessageDigest digest = MessageDigest.getInstance("MD5");
            byte[] bytes = digest.digest(text.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder(bytes.length * 2);
            for (byte b : bytes) {
                hex.append(Character.forDigit((b >> 4) & 0xF, 16));
                hex.append(Character.forDigit(b & 0xF, 16));
            }
            return hex.toString();
        } catch (Exception e) {
            throw new BusinessException(500, "生成登录签名失败");
        }
    }

    private JsonNode post(String path, String body) {
        JsonNode root = parse(send(path, body, null).getBody());
        if (root.path("retcode").asInt(-1) != 0) {
            throw new BusinessException("米游社返回：" + root.path("message").asText());
        }
        return root;
    }

    private ResponseEntity<String> send(String path, String body, String ds) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.setAccept(Collections.singletonList(MediaType.APPLICATION_JSON));
        headers.set("User-Agent", USER_AGENT);
        headers.set("x-rpc-app_id", APP_ID);
        headers.set("x-rpc-device_id", deviceId);
        headers.set("x-rpc-client_type", "2");
        headers.set("x-rpc-game_biz", "bbs_cn");
        headers.set("x-rpc-app_version", APP_VERSION);
        headers.set("x-rpc-sdk_version", APP_VERSION);
        headers.set("x-rpc-account_version", APP_VERSION);
        headers.set("x-rpc-device_name", "PC");
        headers.set("x-rpc-sys_version", "12");
        headers.set("x-rpc-lifecycle_id", lifecycleId);
        if (ds != null) {
            headers.set("DS", ds);
        }
        try {
            return restTemplate.exchange(PASSPORT + path, HttpMethod.POST,
                    new HttpEntity<>(body, headers), String.class);
        } catch (RestClientException e) {
            throw new BusinessException("无法连接米游社登录服务，请检查网络后重试");
        }
    }

    private JsonNode parse(String text) {
        try {
            return objectMapper.readTree(text == null ? "{}" : text);
        } catch (Exception e) {
            throw new BusinessException("米游社返回内容无法识别");
        }
    }
}
