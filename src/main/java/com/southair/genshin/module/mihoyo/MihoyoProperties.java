package com.southair.genshin.module.mihoyo;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

/**
 * 米游社接口配置。
 *
 * <p>接口签名参数与签到活动 ID 都可能随官方调整而变化，因此全部放进配置，
 * 需要时可通过 application.yml 或环境变量覆盖，无需改代码。</p>
 */
@Component
@ConfigurationProperties(prefix = "app.mihoyo")
public class MihoyoProperties {

    /** 实时便笺接口域名 */
    private String recordBase = "https://api-takumi-record.mihoyo.com";
    /** 签到接口域名 */
    private String signBase = "https://api-takumi.mihoyo.com";
    /** Web 端 DS 签名盐值 */
    private String salt = "xV8v4Qu54lUKrEYFZkJhB8cuOh9Asafs";
    /** 签名使用的客户端版本 */
    private String appVersion = "2.112.0";
    /** 签名使用的客户端类型（5 = Web） */
    private int clientType = 5;
    /** 请求头 User-Agent（与 appVersion 保持一致，旧版本可能读不到新角色） */
    private String userAgent = "Mozilla/5.0 (Linux; Android 12; Unspecified Device) "
            + "AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/103.0.5060.129 "
            + "Mobile Safari/537.36 miHoYoBBS/2.112.0";
    /** 原神签到活动 ID */
    private String genshinActId = "e202311201442471";
    /** 星穹铁道签到活动 ID */
    private String starrailActId = "e202304121516551";
    /** 自动签到检查间隔（毫秒），默认 2 小时 */
    private long autoCheckIntervalMs = 7200000L;
    /** 启动后首次检查延迟（毫秒） */
    private long autoCheckInitialDelayMs = 60000L;

    public String getRecordBase() {
        return recordBase;
    }

    public void setRecordBase(String recordBase) {
        this.recordBase = recordBase;
    }

    public String getSignBase() {
        return signBase;
    }

    public void setSignBase(String signBase) {
        this.signBase = signBase;
    }

    public String getSalt() {
        return salt;
    }

    public void setSalt(String salt) {
        this.salt = salt;
    }

    public String getAppVersion() {
        return appVersion;
    }

    public void setAppVersion(String appVersion) {
        this.appVersion = appVersion;
    }

    public int getClientType() {
        return clientType;
    }

    public void setClientType(int clientType) {
        this.clientType = clientType;
    }

    public String getUserAgent() {
        return userAgent;
    }

    public void setUserAgent(String userAgent) {
        this.userAgent = userAgent;
    }

    public String getGenshinActId() {
        return genshinActId;
    }

    public void setGenshinActId(String genshinActId) {
        this.genshinActId = genshinActId;
    }

    public String getStarrailActId() {
        return starrailActId;
    }

    public void setStarrailActId(String starrailActId) {
        this.starrailActId = starrailActId;
    }

    public long getAutoCheckIntervalMs() {
        return autoCheckIntervalMs;
    }

    public void setAutoCheckIntervalMs(long autoCheckIntervalMs) {
        this.autoCheckIntervalMs = autoCheckIntervalMs;
    }

    public long getAutoCheckInitialDelayMs() {
        return autoCheckInitialDelayMs;
    }

    public void setAutoCheckInitialDelayMs(long autoCheckInitialDelayMs) {
        this.autoCheckInitialDelayMs = autoCheckInitialDelayMs;
    }
}
