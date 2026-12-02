package com.southair.genshin.module.mihoyo.dto;

/**
 * 米游社绑定状态（不包含 Cookie）。
 */
public class MihoyoBindingVO {

    private boolean bound;
    private String game;
    private String uid;
    private String server;
    /** 掩码后的米游社账号 */
    private String account;
    private boolean autoCheckIn;
    private boolean checkedInToday;
    private String lastCheckInDate;
    private String lastCheckInMessage;
    private String lastCheckInAt;

    public boolean isBound() {
        return bound;
    }

    public void setBound(boolean bound) {
        this.bound = bound;
    }

    public String getGame() {
        return game;
    }

    public void setGame(String game) {
        this.game = game;
    }

    public String getUid() {
        return uid;
    }

    public void setUid(String uid) {
        this.uid = uid;
    }

    public String getServer() {
        return server;
    }

    public void setServer(String server) {
        this.server = server;
    }

    public String getAccount() {
        return account;
    }

    public void setAccount(String account) {
        this.account = account;
    }

    public boolean isAutoCheckIn() {
        return autoCheckIn;
    }

    public void setAutoCheckIn(boolean autoCheckIn) {
        this.autoCheckIn = autoCheckIn;
    }

    public boolean isCheckedInToday() {
        return checkedInToday;
    }

    public void setCheckedInToday(boolean checkedInToday) {
        this.checkedInToday = checkedInToday;
    }

    public String getLastCheckInDate() {
        return lastCheckInDate;
    }

    public void setLastCheckInDate(String lastCheckInDate) {
        this.lastCheckInDate = lastCheckInDate;
    }

    public String getLastCheckInMessage() {
        return lastCheckInMessage;
    }

    public void setLastCheckInMessage(String lastCheckInMessage) {
        this.lastCheckInMessage = lastCheckInMessage;
    }

    public String getLastCheckInAt() {
        return lastCheckInAt;
    }

    public void setLastCheckInAt(String lastCheckInAt) {
        this.lastCheckInAt = lastCheckInAt;
    }
}
