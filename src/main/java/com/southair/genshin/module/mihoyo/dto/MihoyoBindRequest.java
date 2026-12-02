package com.southair.genshin.module.mihoyo.dto;

import javax.validation.constraints.NotBlank;

/**
 * 绑定米游社账号的请求。
 */
public class MihoyoBindRequest {

    @NotBlank(message = "请填写游戏 UID")
    private String uid;

    @NotBlank(message = "请粘贴米游社 Cookie")
    private String cookie;

    private boolean autoCheckIn;

    public String getUid() {
        return uid;
    }

    public void setUid(String uid) {
        this.uid = uid;
    }

    public String getCookie() {
        return cookie;
    }

    public void setCookie(String cookie) {
        this.cookie = cookie;
    }

    public boolean isAutoCheckIn() {
        return autoCheckIn;
    }

    public void setAutoCheckIn(boolean autoCheckIn) {
        this.autoCheckIn = autoCheckIn;
    }
}
