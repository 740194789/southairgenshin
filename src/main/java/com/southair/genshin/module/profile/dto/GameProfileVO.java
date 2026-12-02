package com.southair.genshin.module.profile.dto;

/**
 * UID 档案展示信息。
 */
public class GameProfileVO {

    /** 基础游戏 */
    private String game;
    /** 数据存储键：genshin 或 genshin#100000000 */
    private String key;
    private String uid;
    private String label;
    private boolean isDefault;
    private long wishCount;
    private boolean hasResource;
    private boolean hasBinding;

    public String getGame() {
        return game;
    }

    public void setGame(String game) {
        this.game = game;
    }

    public String getKey() {
        return key;
    }

    public void setKey(String key) {
        this.key = key;
    }

    public String getUid() {
        return uid;
    }

    public void setUid(String uid) {
        this.uid = uid;
    }

    public String getLabel() {
        return label;
    }

    public void setLabel(String label) {
        this.label = label;
    }

    public boolean isDefault() {
        return isDefault;
    }

    public void setDefault(boolean isDefault) {
        this.isDefault = isDefault;
    }

    public long getWishCount() {
        return wishCount;
    }

    public void setWishCount(long wishCount) {
        this.wishCount = wishCount;
    }

    public boolean isHasResource() {
        return hasResource;
    }

    public void setHasResource(boolean hasResource) {
        this.hasResource = hasResource;
    }

    public boolean isHasBinding() {
        return hasBinding;
    }

    public void setHasBinding(boolean hasBinding) {
        this.hasBinding = hasBinding;
    }
}
