package com.southair.genshin.common;

/**
 * 支持的游戏类型。
 *
 * <p>多 UID 档案使用「游戏#UID」作为存储键，例如 <code>genshin#100000000</code>。
 * 这样抽卡记录、资源、保底快照与米游社绑定都能按档案自然隔离，
 * 旧数据继续使用 <code>genshin</code> / <code>starrail</code>，即「默认档案」。</p>
 */
public final class GameType {

    /** 原神 */
    public static final String GENSHIN = "genshin";
    /** 崩坏：星穹铁道 */
    public static final String STAR_RAIL = "starrail";
    /** 档案键分隔符 */
    public static final String PROFILE_SEPARATOR = "#";

    private GameType() {
    }

    /**
     * 归一化游戏标识：保留合法的 #UID 后缀，无法识别时回退到原神。
     */
    public static String normalize(String game) {
        String base = base(game);
        String uid = profileUid(game);
        return uid.isEmpty() ? base : base + PROFILE_SEPARATOR + uid;
    }

    /**
     * 去掉档案后缀后的基础游戏。
     */
    public static String base(String game) {
        if (game == null) {
            return GENSHIN;
        }
        String value = game.trim().toLowerCase();
        int index = value.indexOf('#');
        if (index >= 0) {
            value = value.substring(0, index);
        }
        if (value.equals("starrail") || value.equals("star_rail") || value.equals("star-rail")
                || value.equals("sr") || value.equals("hsr")) {
            return STAR_RAIL;
        }
        return GENSHIN;
    }

    /**
     * 档案 UID：没有后缀或后缀不是 9–10 位数字时返回空字符串。
     */
    public static String profileUid(String game) {
        if (game == null) {
            return "";
        }
        int index = game.indexOf('#');
        if (index < 0) {
            return "";
        }
        String uid = game.substring(index + 1).trim();
        return uid.matches("\\d{9,10}") ? uid : "";
    }

    /**
     * 组合基础游戏与 UID；UID 为空时返回默认档案键。
     */
    public static String key(String game, String uid) {
        String base = base(game);
        String value = uid == null ? "" : uid.trim();
        return value.isEmpty() ? base : base + PROFILE_SEPARATOR + value;
    }

    public static boolean isStarRail(String game) {
        return STAR_RAIL.equals(base(game));
    }
}
