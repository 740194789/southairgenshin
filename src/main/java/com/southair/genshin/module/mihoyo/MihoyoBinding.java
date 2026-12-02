package com.southair.genshin.module.mihoyo;

import com.southair.genshin.common.BaseEntity;

import javax.persistence.Column;
import javax.persistence.Entity;
import javax.persistence.GeneratedValue;
import javax.persistence.GenerationType;
import javax.persistence.Id;
import javax.persistence.Lob;
import javax.persistence.Table;
import javax.persistence.UniqueConstraint;
import java.time.LocalDateTime;

/**
 * 米游社账号绑定：每个登录用户、每个游戏各一条。
 *
 * <p>Cookie 只保存加密后的密文，接口层不会把它返回给前端。</p>
 */
@Entity
@Table(name = "t_mihoyo_binding",
        uniqueConstraints = @UniqueConstraint(columnNames = {"user_id", "game"}))
public class MihoyoBinding extends BaseEntity {

    private static final long serialVersionUID = 1L;

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "user_id", nullable = false)
    private Long userId;

    @Column(nullable = false, length = 32)
    private String game;

    /** 游戏内 UID */
    @Column(nullable = false, length = 16)
    private String uid;

    /** 米游社接口区服参数，如 cn_gf01 / cn_qd01 */
    @Column(nullable = false, length = 32)
    private String server;

    /** 米游社账号 ID（ltuid / account_id），仅用于展示掩码 */
    @Column(name = "account_id", length = 64)
    private String accountId;

    /** 加密后的 Cookie */
    @Lob
    @Column(name = "cookie_cipher", nullable = false)
    private String cookieCipher;

    @Column(name = "auto_check_in", nullable = false)
    private boolean autoCheckIn;

    /** 最近一次签到成功的日期（yyyy-MM-dd） */
    @Column(name = "last_check_in_date", length = 10)
    private String lastCheckInDate;

    @Column(name = "last_check_in_message", length = 200)
    private String lastCheckInMessage;

    @Column(name = "last_check_in_at")
    private LocalDateTime lastCheckInAt;

    /** 最近一次尝试签到的日期，用于限制每天的失败重试次数 */
    @Column(name = "last_attempt_date", length = 10)
    private String lastAttemptDate;

    @Column(name = "attempt_count", nullable = false)
    private int attemptCount;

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

    public String getServer() {
        return server;
    }

    public void setServer(String server) {
        this.server = server;
    }

    public String getAccountId() {
        return accountId;
    }

    public void setAccountId(String accountId) {
        this.accountId = accountId;
    }

    public String getCookieCipher() {
        return cookieCipher;
    }

    public void setCookieCipher(String cookieCipher) {
        this.cookieCipher = cookieCipher;
    }

    public boolean isAutoCheckIn() {
        return autoCheckIn;
    }

    public void setAutoCheckIn(boolean autoCheckIn) {
        this.autoCheckIn = autoCheckIn;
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

    public LocalDateTime getLastCheckInAt() {
        return lastCheckInAt;
    }

    public void setLastCheckInAt(LocalDateTime lastCheckInAt) {
        this.lastCheckInAt = lastCheckInAt;
    }

    public String getLastAttemptDate() {
        return lastAttemptDate;
    }

    public void setLastAttemptDate(String lastAttemptDate) {
        this.lastAttemptDate = lastAttemptDate;
    }

    public int getAttemptCount() {
        return attemptCount;
    }

    public void setAttemptCount(int attemptCount) {
        this.attemptCount = attemptCount;
    }
}
