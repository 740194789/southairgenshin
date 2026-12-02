package com.southair.genshin.module.mihoyo.dto;

import java.util.ArrayList;
import java.util.List;

/**
 * 实时便笺。后端把原神与星铁的字段统一成同一组指标，前端只负责展示。
 */
public class MihoyoNoteVO {

    private boolean bound;
    private String game;
    private String uid;
    private String server;
    private boolean autoCheckIn;
    private boolean checkedInToday;
    private String lastCheckInMessage;
    private long fetchedAt;
    /** 参量质变仪等附加信息（仅原神） */
    private String extraText;
    private List<Metric> metrics = new ArrayList<>();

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

    public String getLastCheckInMessage() {
        return lastCheckInMessage;
    }

    public void setLastCheckInMessage(String lastCheckInMessage) {
        this.lastCheckInMessage = lastCheckInMessage;
    }

    public long getFetchedAt() {
        return fetchedAt;
    }

    public void setFetchedAt(long fetchedAt) {
        this.fetchedAt = fetchedAt;
    }

    public String getExtraText() {
        return extraText;
    }

    public void setExtraText(String extraText) {
        this.extraText = extraText;
    }

    public List<Metric> getMetrics() {
        return metrics;
    }

    public void setMetrics(List<Metric> metrics) {
        this.metrics = metrics;
    }

    /**
     * 单项指标：value 已经拼好展示文本，percent 用于进度条。
     */
    public static class Metric {

        private String key;
        private String label;
        private String value;
        private String note;
        private int percent;

        public Metric() {
        }

        public Metric(String key, String label, String value, String note, int percent) {
            this.key = key;
            this.label = label;
            this.value = value;
            this.note = note;
            this.percent = percent;
        }

        public String getKey() {
            return key;
        }

        public void setKey(String key) {
            this.key = key;
        }

        public String getLabel() {
            return label;
        }

        public void setLabel(String label) {
            this.label = label;
        }

        public String getValue() {
            return value;
        }

        public void setValue(String value) {
            this.value = value;
        }

        public String getNote() {
            return note;
        }

        public void setNote(String note) {
            this.note = note;
        }

        public int getPercent() {
            return percent;
        }

        public void setPercent(int percent) {
            this.percent = percent;
        }
    }
}
