package com.southair.genshin.module.backup;

/**
 * 档案之间同步数据的请求：source / target 为档案键（如 genshin、genshin#100000000）。
 */
public class ProfileSyncRequest {

    private String source;

    private String target;

    /** merge（默认，保留目标已有记录并跳过重复） / replace（先清空目标记录） */
    private String mode;

    public String getSource() {
        return source;
    }

    public void setSource(String source) {
        this.source = source;
    }

    public String getTarget() {
        return target;
    }

    public void setTarget(String target) {
        this.target = target;
    }

    public String getMode() {
        return mode;
    }

    public void setMode(String mode) {
        this.mode = mode;
    }
}
