package com.southair.genshin.module.profile;

import com.southair.genshin.common.BaseEntity;

import javax.persistence.Column;
import javax.persistence.Entity;
import javax.persistence.GeneratedValue;
import javax.persistence.GenerationType;
import javax.persistence.Id;
import javax.persistence.Table;
import javax.persistence.UniqueConstraint;

/**
 * 游戏 UID 档案：每个登录用户、每个基础游戏下可以有多个 UID。
 *
 * <p>实际数据使用 <code>游戏#UID</code> 作为存储键；本表用于记住用户创建过哪些档案，
 * 「默认档案」不落库，由服务层固定返回。</p>
 */
@Entity
@Table(name = "t_game_profile",
        uniqueConstraints = @UniqueConstraint(columnNames = {"user_id", "game", "uid"}))
public class GameProfile extends BaseEntity {

    private static final long serialVersionUID = 1L;

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "user_id", nullable = false)
    private Long userId;

    /** 基础游戏：genshin / starrail */
    @Column(nullable = false, length = 16)
    private String game;

    @Column(nullable = false, length = 16)
    private String uid;

    @Column(length = 32)
    private String label;

    public Long getId() {
        return id;
    }

    public void setId(Long id) {
        this.id = id;
    }

    public Long getUserId() {
        return userId;
    }

    public void setUserId(Long userId) {
        this.userId = userId;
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

    public String getLabel() {
        return label;
    }

    public void setLabel(String label) {
        this.label = label;
    }
}
