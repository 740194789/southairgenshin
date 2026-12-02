package com.southair.genshin.module.resource;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.southair.genshin.common.BaseEntity;
import org.hibernate.annotations.ColumnDefault;

import javax.persistence.Column;
import javax.persistence.Entity;
import javax.persistence.GeneratedValue;
import javax.persistence.GenerationType;
import javax.persistence.Id;
import javax.persistence.Table;
import javax.persistence.UniqueConstraint;

/**
 * 账号资源：原石、摩拉、纠缠之缘、相遇之缘、创世结晶。
 *
 * <p>每个用户在每个游戏下仅一条记录。</p>
 */
@Entity
@Table(name = "t_account_resource", uniqueConstraints = {
        @UniqueConstraint(name = "uk_resource_user_game", columnNames = {"user_id", "game"})
})
public class AccountResource extends BaseEntity {

    private static final long serialVersionUID = 1L;

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @JsonIgnore
    @Column(name = "user_id", nullable = false)
    private Long userId;

    /** 游戏：genshin / starrail，多 UID 时为 genshin#100000000 */
    @Column(name = "game", length = 32)
    private String game;

    /** 原石 / 星琼 */
    @Column(nullable = false)
    private Long primogems = 0L;

    /** 摩拉 / 信用点 */
    @Column(nullable = false)
    private Long mora = 0L;

    /** 纠缠之缘 / 星轨专票（限定池抽数） */
    @Column(name = "intertwined_fates", nullable = false)
    private Long intertwinedFates = 0L;

    /** 相遇之缘 / 星轨通票（常驻池抽数） */
    @Column(name = "acquainted_fates", nullable = false)
    private Long acquaintedFates = 0L;

    /** 创世结晶 / 古老梦华（可兑换原石 / 星琼） */
    @Column(name = "genesis_crystals", nullable = false)
    @ColumnDefault("0")
    private Long genesisCrystals = 0L;

    /** 每天自动累积的原石 / 星琼（旧数据为 null，按 0 处理） */
    @Column(name = "daily_primogems")
    private Long dailyPrimogems = 0L;

    /** 上次自动累积日期（yyyy-MM-dd），为空表示尚未开始累积 */
    @Column(name = "last_accrual_date", length = 10)
    private String lastAccrualDate;

    /** 客户端编辑时间（epoch 毫秒），用于多端合并时判定新旧 */
    @Column(name = "edited_at")
    private Long editedAt;

    /** 大英雄的经验（角色经验书，20000 经验 / 本） */
    @Column(name = "hero_wit")
    private Long heroWit = 0L;

    /** 冒险家的经验（角色经验书，5000 经验 / 本） */
    @Column(name = "adventurer_exp")
    private Long adventurerExp = 0L;

    /** 流浪者的经验（角色经验书，1000 经验 / 本） */
    @Column(name = "wanderer_advice")
    private Long wandererAdvice = 0L;

    /** 祝圣油膏（圣遗物经验素材，2500 经验 / 个） */
    @Column(name = "sanctifying_unction")
    private Long sanctifyingUnction = 0L;

    /** 祝圣精华（圣遗物经验素材，10000 经验 / 个） */
    @Column(name = "sanctifying_essence")
    private Long sanctifyingEssence = 0L;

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

    public Long getPrimogems() {
        return primogems;
    }

    public void setPrimogems(Long primogems) {
        this.primogems = primogems;
    }

    public Long getMora() {
        return mora;
    }

    public void setMora(Long mora) {
        this.mora = mora;
    }

    public Long getIntertwinedFates() {
        return intertwinedFates;
    }

    public void setIntertwinedFates(Long intertwinedFates) {
        this.intertwinedFates = intertwinedFates;
    }

    public Long getAcquaintedFates() {
        return acquaintedFates;
    }

    public void setAcquaintedFates(Long acquaintedFates) {
        this.acquaintedFates = acquaintedFates;
    }

    public Long getGenesisCrystals() {
        return genesisCrystals;
    }

    public void setGenesisCrystals(Long genesisCrystals) {
        this.genesisCrystals = genesisCrystals;
    }

    public Long getEditedAt() {
        return editedAt;
    }

    public void setEditedAt(Long editedAt) {
        this.editedAt = editedAt;
    }

    public Long getDailyPrimogems() {
        return dailyPrimogems;
    }

    public void setDailyPrimogems(Long dailyPrimogems) {
        this.dailyPrimogems = dailyPrimogems;
    }

    public String getLastAccrualDate() {
        return lastAccrualDate;
    }

    public void setLastAccrualDate(String lastAccrualDate) {
        this.lastAccrualDate = lastAccrualDate;
    }

    public Long getHeroWit() {
        return heroWit;
    }

    public void setHeroWit(Long heroWit) {
        this.heroWit = heroWit;
    }

    public Long getAdventurerExp() {
        return adventurerExp;
    }

    public void setAdventurerExp(Long adventurerExp) {
        this.adventurerExp = adventurerExp;
    }

    public Long getWandererAdvice() {
        return wandererAdvice;
    }

    public void setWandererAdvice(Long wandererAdvice) {
        this.wandererAdvice = wandererAdvice;
    }

    public Long getSanctifyingUnction() {
        return sanctifyingUnction;
    }

    public void setSanctifyingUnction(Long sanctifyingUnction) {
        this.sanctifyingUnction = sanctifyingUnction;
    }

    public Long getSanctifyingEssence() {
        return sanctifyingEssence;
    }

    public void setSanctifyingEssence(Long sanctifyingEssence) {
        this.sanctifyingEssence = sanctifyingEssence;
    }
}
