package com.southair.genshin.module.mihoyo.dto;

/**
 * 签到结果。
 */
public class MihoyoCheckInVO {

    private boolean success;
    private boolean alreadySigned;
    private String message;
    private String date;
    private String rewardName;

    public boolean isSuccess() {
        return success;
    }

    public void setSuccess(boolean success) {
        this.success = success;
    }

    public boolean isAlreadySigned() {
        return alreadySigned;
    }

    public void setAlreadySigned(boolean alreadySigned) {
        this.alreadySigned = alreadySigned;
    }

    public String getMessage() {
        return message;
    }

    public void setMessage(String message) {
        this.message = message;
    }

    public String getDate() {
        return date;
    }

    public void setDate(String date) {
        this.date = date;
    }

    public String getRewardName() {
        return rewardName;
    }

    public void setRewardName(String rewardName) {
        this.rewardName = rewardName;
    }
}
