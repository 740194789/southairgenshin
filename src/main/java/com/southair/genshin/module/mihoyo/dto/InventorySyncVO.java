package com.southair.genshin.module.mihoyo.dto;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 官方养成计算接口同步回来的背包材料。
 */
public class InventorySyncVO {

    /** 材料 ID → 当前持有数量 */
    private Map<String, Integer> owned = new LinkedHashMap<>();
    /** 材料 ID → 官方计算的缺口 */
    private Map<String, Integer> lack = new LinkedHashMap<>();
    private List<Material> materials = new ArrayList<>();
    private long syncedAt;

    public Map<String, Integer> getOwned() {
        return owned;
    }

    public void setOwned(Map<String, Integer> owned) {
        this.owned = owned;
    }

    public Map<String, Integer> getLack() {
        return lack;
    }

    public void setLack(Map<String, Integer> lack) {
        this.lack = lack;
    }

    public List<Material> getMaterials() {
        return materials;
    }

    public void setMaterials(List<Material> materials) {
        this.materials = materials;
    }

    public long getSyncedAt() {
        return syncedAt;
    }

    public void setSyncedAt(long syncedAt) {
        this.syncedAt = syncedAt;
    }

    public static class Material {

        private String id;
        private String name;
        private int num;
        private int lackNum;
        private int level;

        public String getId() {
            return id;
        }

        public void setId(String id) {
            this.id = id;
        }

        public String getName() {
            return name;
        }

        public void setName(String name) {
            this.name = name;
        }

        public int getNum() {
            return num;
        }

        public void setNum(int num) {
            this.num = num;
        }

        public int getLackNum() {
            return lackNum;
        }

        public void setLackNum(int lackNum) {
            this.lackNum = lackNum;
        }

        public int getLevel() {
            return level;
        }

        public void setLevel(int level) {
            this.level = level;
        }
    }
}
