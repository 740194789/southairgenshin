package com.southair.genshin.module.profile.dto;

/**
 * 新建 / 更新 UID 档案。
 */
public class ProfileRequest {

    private String uid;
    private String label;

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
}
