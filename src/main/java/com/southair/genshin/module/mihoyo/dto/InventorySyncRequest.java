package com.southair.genshin.module.mihoyo.dto;

/**
 * 同步养成计算背包：前端把当前计算方案传给后端，由后端调用米游社官方计算接口。
 */
public class InventorySyncRequest {

    private Long avatarId;
    private int avatarLevelCurrent;
    private int avatarLevelTarget;
    private String element;
    private int talentTarget;
    private Long weaponId;
    private int weaponLevelCurrent;
    private int weaponLevelTarget;

    public Long getAvatarId() {
        return avatarId;
    }

    public void setAvatarId(Long avatarId) {
        this.avatarId = avatarId;
    }

    public int getAvatarLevelCurrent() {
        return avatarLevelCurrent;
    }

    public void setAvatarLevelCurrent(int avatarLevelCurrent) {
        this.avatarLevelCurrent = avatarLevelCurrent;
    }

    public int getAvatarLevelTarget() {
        return avatarLevelTarget;
    }

    public void setAvatarLevelTarget(int avatarLevelTarget) {
        this.avatarLevelTarget = avatarLevelTarget;
    }

    public String getElement() {
        return element;
    }

    public void setElement(String element) {
        this.element = element;
    }

    public int getTalentTarget() {
        return talentTarget;
    }

    public void setTalentTarget(int talentTarget) {
        this.talentTarget = talentTarget;
    }

    public Long getWeaponId() {
        return weaponId;
    }

    public void setWeaponId(Long weaponId) {
        this.weaponId = weaponId;
    }

    public int getWeaponLevelCurrent() {
        return weaponLevelCurrent;
    }

    public void setWeaponLevelCurrent(int weaponLevelCurrent) {
        this.weaponLevelCurrent = weaponLevelCurrent;
    }

    public int getWeaponLevelTarget() {
        return weaponLevelTarget;
    }

    public void setWeaponLevelTarget(int weaponLevelTarget) {
        this.weaponLevelTarget = weaponLevelTarget;
    }
}
