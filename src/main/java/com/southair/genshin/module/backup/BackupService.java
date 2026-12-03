package com.southair.genshin.module.backup;

import com.southair.genshin.common.BusinessException;
import com.southair.genshin.common.GameType;
import com.southair.genshin.module.profile.ProfileService;
import com.southair.genshin.module.resource.AccountResource;
import com.southair.genshin.module.resource.AccountResourceRepository;
import com.southair.genshin.module.wish.WishPitySnapshotRepository;
import com.southair.genshin.module.wish.WishRecord;
import com.southair.genshin.module.wish.WishRecordRepository;
import com.southair.genshin.module.wish.WishService;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * 数据备份：导出 / 导入（资源快照 + 抽卡记录）。
 *
 * <p>导入支持两种模式：</p>
 * <ul>
 *     <li>merge（默认）：保留现有抽卡记录，重复记录自动跳过；资源按备份覆盖</li>
 *     <li>replace：先清空当前账号的抽卡记录，再全量写入；资源按备份覆盖</li>
 * </ul>
 */
@Service
public class BackupService {

    private static final int BACKUP_VERSION = 4;
    private static final int FULL_BACKUP_VERSION = 5;
    private static final int MAX_RECORDS = 2000;
    private static final long MAX_PRIMOGEMS = 999_999_999L;
    private static final long MAX_FATES = 99_999L;

    private static final String[] GAMES = {GameType.GENSHIN, GameType.STAR_RAIL};

    private final WishRecordRepository wishRepository;
    private final AccountResourceRepository resourceRepository;
    private final WishPitySnapshotRepository pitySnapshotRepository;
    private final ProfileService profileService;

    public BackupService(WishRecordRepository wishRepository,
                         AccountResourceRepository resourceRepository,
                         WishPitySnapshotRepository pitySnapshotRepository,
                         ProfileService profileService) {
        this.wishRepository = wishRepository;
        this.resourceRepository = resourceRepository;
        this.pitySnapshotRepository = pitySnapshotRepository;
        this.profileService = profileService;
    }

    @Transactional(readOnly = true)
    public BackupVO export(Long userId, String game) {
        String gameKey = GameType.normalize(game);
        BackupVO backup = new BackupVO();
        backup.setApp("SouthAir Genshin");
        backup.setVersion(BACKUP_VERSION);
        backup.setGame(gameKey);
        backup.setExportedAt(LocalDateTime.now());
        backup.setResource(resourceRepository.findByUserIdAndGame(userId, gameKey).orElse(null));
        backup.setWishes(wishRepository.findByUserIdAndGameOrderByWishTimeAsc(userId, gameKey));
        return backup;
    }

    @Transactional(readOnly = true)
    public FullBackupVO exportAll(Long userId) {
        return exportAll(userId, false);
    }

    /**
     * @param markNewest 把每条资源标记为刚修改：覆盖上传云端时使用，
     *                   另一端才会判定本机这份最新；必须在计算校验值之前完成
     */
    @Transactional(readOnly = true)
    public FullBackupVO exportAll(Long userId, boolean markNewest) {
        FullBackupVO backup = new FullBackupVO();
        backup.setExportedAt(LocalDateTime.now());
        for (String game : GAMES) {
            backup.getGames().put(game, export(userId, game));
        }
        // 多 UID 档案单独放在 profiles，旧版本客户端会忽略该字段
        for (String key : profileService.allKeys(userId)) {
            if (!GameType.profileUid(key).isEmpty()) {
                backup.getProfiles().put(key, export(userId, key));
            }
        }
        if (markNewest) {
            long stamp = System.currentTimeMillis();
            for (BackupVO game : backup.getGames().values()) {
                markResourceNewest(game, stamp);
            }
            for (BackupVO game : backup.getProfiles().values()) {
                markResourceNewest(game, stamp);
            }
        }
        return backup;
    }

    private void markResourceNewest(BackupVO backup, long stamp) {
        AccountResource resource = backup == null ? null : backup.getResource();
        if (resource != null) {
            resource.setEditedAt(stamp);
        }
    }

    /**
     * 档案之间同步数据：把来源档案（默认档案或某个 UID）的抽卡记录与资源
     * 合并 / 覆盖到目标档案，默认档案里的旧数据因此可以迁到指定 UID。
     */
    @Transactional
    public ImportResultVO syncProfile(Long userId, String source, String target, String mode) {
        String sourceKey = requireProfileKey(source);
        String targetKey = requireProfileKey(target);
        if (sourceKey.equals(targetKey)) {
            throw new BusinessException("来源档案和目标档案不能相同");
        }
        if (!GameType.base(sourceKey).equals(GameType.base(targetKey))) {
            throw new BusinessException("只能在同一个游戏的档案之间同步数据");
        }
        BackupVO data = export(userId, sourceKey);
        if (data.getResource() == null
                && (data.getWishes() == null || data.getWishes().isEmpty())) {
            throw new BusinessException("来源档案没有可同步的数据");
        }
        String uid = GameType.profileUid(targetKey);
        if (!uid.isEmpty()) {
            profileService.ensure(userId, GameType.base(targetKey), uid);
        }
        return importData(userId, targetKey, data, mode, true);
    }

    /** 档案键校验：只接受 genshin / starrail 或它们加 #UID 的形式 */
    private String requireProfileKey(String raw) {
        String text = raw == null ? "" : raw.trim().toLowerCase();
        String key = GameType.normalize(text);
        boolean known = key.equals(text) && (text.equals(GameType.base(text))
                || text.equals(GameType.key(text, GameType.profileUid(text))));
        if (!known) {
            throw new BusinessException("档案标识不正确：" + raw);
        }
        return key;
    }

    /**
     * 全量导入：默认档案与多 UID 档案分别写入，结果合并统计。
     */
    @Transactional
    public ImportResultVO importAll(Long userId, FullBackupVO backup, String mode) {
        Map<String, BackupVO> all = new java.util.LinkedHashMap<>();
        if (backup != null && backup.getGames() != null) {
            all.putAll(backup.getGames());
        }
        if (backup != null && backup.getProfiles() != null) {
            all.putAll(backup.getProfiles());
        }
        if (all.isEmpty()) {
            throw new BusinessException("全量备份文件中没有可导入的数据");
        }
        if (backup.getVersion() > FULL_BACKUP_VERSION) {
            throw new BusinessException("备份文件版本过新，请升级应用后再导入");
        }

        ImportResultVO total = new ImportResultVO();
        total.setMode("replace".equalsIgnoreCase(mode) ? "replace" : "merge");
        for (Map.Entry<String, BackupVO> entry : all.entrySet()) {
            String raw = entry.getKey() == null ? "" : entry.getKey().trim().toLowerCase();
            String key = GameType.normalize(raw);
            String base = GameType.base(key);
            String uid = GameType.profileUid(key);
            boolean known = key.equalsIgnoreCase(raw)
                    && (raw.equals(base) || raw.equals(base + GameType.PROFILE_SEPARATOR + uid));
            if (!known) {
                throw new BusinessException("备份文件中包含未知游戏：" + entry.getKey());
            }
            // 空档案也保留档案记录，方便换设备后继续使用
            if (!uid.isEmpty()) {
                profileService.ensure(userId, base, uid);
            }
            BackupVO gameBackup = entry.getValue();
            if (gameBackup == null) {
                continue;
            }
            // 空游戏（既没有资源也没有抽卡记录）直接跳过，不视为错误
            if (gameBackup.getResource() == null
                    && (gameBackup.getWishes() == null || gameBackup.getWishes().isEmpty())) {
                continue;
            }
            ImportResultVO result = importData(userId, key, gameBackup, mode);
            total.setWishes(total.getWishes() + result.getWishes());
            total.setSkipped(total.getSkipped() + result.getSkipped());
            total.setResourceUpdated(total.isResourceUpdated() || result.isResourceUpdated());
        }
        return total;
    }

    @Transactional
    public ImportResultVO importData(Long userId, String game, BackupVO backup, String mode) {
        return importData(userId, game, backup, mode, false);
    }

    /**
     * @param forceResource 档案同步等主动操作时强制采用来源资源，
     *                      避免目标档案刚打开过资源页导致编辑时间更新而跳过同步
     */
    @Transactional
    public ImportResultVO importData(Long userId, String game, BackupVO backup, String mode,
                                     boolean forceResource) {
        if (backup == null) {
            throw new BusinessException("导入内容为空");
        }
        if (backup.getVersion() > BACKUP_VERSION) {
            throw new BusinessException("备份文件版本过新，请升级应用后再导入");
        }
        String gameKey = GameType.normalize(game);

        List<WishRecord> wishes = backup.getWishes() == null
                ? Collections.emptyList() : backup.getWishes();
        if (backup.getResource() == null && wishes.isEmpty()) {
            throw new BusinessException("备份文件中没有可导入的记录");
        }
        if (wishes.size() > MAX_RECORDS) {
            throw new BusinessException("单次导入最多 " + MAX_RECORDS + " 条抽卡记录");
        }
        // 备份文件不含保底快照：恢复记录后旧快照会与新数据对不上，清空后按记录推导
        if (!wishes.isEmpty()) {
            pitySnapshotRepository.deleteByUserIdAndGame(userId, gameKey);
        }

        boolean replace = "replace".equalsIgnoreCase(mode);
        ImportResultVO result = new ImportResultVO();
        result.setMode(replace ? "replace" : "merge");

        if (backup.getResource() != null) {
            applyResource(userId, gameKey, backup.getResource(), forceResource);
            result.setResourceUpdated(true);
        }

        if (replace) {
            wishRepository.deleteAll(
                    wishRepository.findByUserIdAndGameOrderByWishTimeAsc(userId, gameKey));
        }

        Map<String, Integer> existingCounts = new HashMap<>();
        /* 指针 → 记录当前去重键：备份里带着 clientUid，重新导入同一份备份时按指针判重 */
        Map<String, String> existingPointers = new HashMap<>();
        if (!replace) {
            for (WishRecord saved : wishRepository.findByUserIdAndGameOrderByWishTimeAsc(userId, gameKey)) {
                String savedKey = backupKey(saved);
                existingCounts.merge(savedKey, 1, Integer::sum);
                String pointer = pointerOf(saved.getClientUid());
                if (pointer != null) {
                    existingPointers.put(pointer, savedKey);
                }
            }
        }

        int skipped = 0;
        Map<String, Integer> seen = new HashMap<>();
        for (WishRecord source : wishes) {
            int rarity = clamp(source.getRarity(), 1, 5, 3);
            // 只记录四星角色与五星物品，三星物品、四星武器 / 光锥直接忽略
            if (!WishService.isRecordable(rarity, trim(source.getItemType()))) {
                skipped++;
                continue;
            }
            // 缺名称时按星级给出默认名称
            String itemName = WishService.normalizeItemName(source.getItemName(), rarity);
            LocalDateTime wishTime = source.getWishTime() == null ? LocalDateTime.now() : source.getWishTime();
            String pool = trim(source.getPool());
            String uid = trim(source.getUid());
            String key = backupKey(uid, itemName, pool, wishTime);
            String pointer = pointerOf(source.getClientUid());
            int seenCount = seen.containsKey(key) ? seen.get(key) : 0;

            if (!replace && pointer != null) {
                String existingKey = existingPointers.get(pointer);
                if (existingKey != null) {
                    // 同一条原始记录：用户改过抽数 / 名称 / 时间后，旧备份也不会再插一条
                    if (existingKey.equals(key)) {
                        seen.put(key, seenCount + 1);
                    }
                    skipped++;
                    continue;
                }
            }
            if (!replace && existingCounts.getOrDefault(key, 0) > seenCount) {
                skipped++;
                seen.put(key, seenCount + 1);
                continue;
            }
            WishRecord saved = toWish(userId, gameKey, source, itemName, rarity, wishTime);
            wishRepository.save(saved);
            if (saved.getClientUid() != null) {
                existingPointers.put(saved.getClientUid(), key);
            }
            result.setWishes(result.getWishes() + 1);
            seen.put(key, seenCount + 1);
        }

        result.setSkipped(skipped);
        return result;
    }

    private void applyResource(Long userId, String game, AccountResource source, boolean force) {
        AccountResource target = resourceRepository.findByUserIdAndGame(userId, game).orElseGet(() -> {
            AccountResource created = new AccountResource();
            created.setUserId(userId);
            created.setGame(game);
            return created;
        });
        // 两边都有修改时间时，保留更新的那一份，避免同步把本地刚改的数据覆盖掉。
        // 主动的档案同步（force）直接采用来源这份。
        Long sourceAt = source.getEditedAt();
        Long targetAt = target.getEditedAt();
        if (!force && target.getId() != null && sourceAt != null && targetAt != null
                && targetAt > sourceAt) {
            return;
        }
        target.setPrimogems(clampLong(source.getPrimogems(), 0L, MAX_PRIMOGEMS, 0L));
        target.setMora(clampLong(source.getMora(), 0L, MAX_PRIMOGEMS, 0L));
        target.setIntertwinedFates(clampLong(source.getIntertwinedFates(), 0L, MAX_FATES, 0L));
        target.setAcquaintedFates(clampLong(source.getAcquaintedFates(), 0L, MAX_FATES, 0L));
        target.setGenesisCrystals(clampLong(source.getGenesisCrystals(), 0L, MAX_PRIMOGEMS, 0L));
        target.setDailyPrimogems(clampLong(source.getDailyPrimogems(), 0L, 999999L, 0L));
        target.setHeroWit(clampLong(source.getHeroWit(), 0L, MAX_PRIMOGEMS, 0L));
        target.setAdventurerExp(clampLong(source.getAdventurerExp(), 0L, MAX_PRIMOGEMS, 0L));
        target.setWandererAdvice(clampLong(source.getWandererAdvice(), 0L, MAX_PRIMOGEMS, 0L));
        target.setSanctifyingUnction(clampLong(source.getSanctifyingUnction(), 0L, MAX_PRIMOGEMS, 0L));
        target.setSanctifyingEssence(clampLong(source.getSanctifyingEssence(), 0L, MAX_PRIMOGEMS, 0L));
        // 沿用来源的累积基准日，下次读取时按差额补算，避免丢失两端之间的每日原石
        target.setLastAccrualDate(StringUtils.hasText(source.getLastAccrualDate())
                ? source.getLastAccrualDate() : LocalDate.now().toString());
        // 导入不是手动修改：保留来源的手动修改时间，避免本机因此被误判为最新；
        // 主动同步时标记为刚修改，确保另一端也采用这份资源
        target.setEditedAt(force ? System.currentTimeMillis()
                : (sourceAt != null ? sourceAt : targetAt));
        resourceRepository.save(target);
    }

    private WishRecord toWish(Long userId, String game, WishRecord source, String itemName, int rarity,
                              LocalDateTime wishTime) {
        WishRecord target = new WishRecord();
        target.setUserId(userId);
        target.setGame(game);
        target.setItemName(truncate(itemName, 64));
        target.setItemType(truncate(trim(source.getItemType()), 16));
        target.setPool(truncate(trim(source.getPool()), 16));
        target.setRarity(rarity);
        target.setIsUp(source.getIsUp() == null ? Boolean.FALSE : source.getIsUp());
        target.setPityCount(clamp(source.getPityCount(), 1, 90, 1));
        target.setWishTime(wishTime);
        target.setNote(truncate(trim(source.getNote()), 255));
        target.setCaptureTriggered(Boolean.TRUE.equals(source.getCaptureTriggered()));
        // 旧记录可能没有 uid：缺省时用目标档案的 UID 兜底
        String uid = trim(source.getUid());
        if (uid == null || uid.isEmpty()) {
            uid = GameType.profileUid(game);
        }
        target.setUid(truncate(uid, 32));
        String pointer = pointerOf(source.getClientUid());
        target.setClientUid(pointer != null ? pointer : UUID.randomUUID().toString());
        target.setEditedAt(source.getEditedAt() != null
                ? source.getEditedAt() : System.currentTimeMillis());
        return target;
    }

    /** 备份里的 clientUid 即记录指针：原样保留，保证再次导入时能识别同一条记录。 */
    private String pointerOf(String clientUid) {
        if (!StringUtils.hasText(clientUid)) {
            return null;
        }
        return truncate(clientUid.trim(), 64);
    }

    private String backupKey(WishRecord record) {
        return backupKey(record.getUid(), record.getItemName(), record.getPool(), record.getWishTime());
    }

    private String backupKey(String uid, String itemName, String pool, LocalDateTime wishTime) {
        return (uid == null ? "" : uid) + "\u0001" + (itemName == null ? "" : itemName)
                + "\u0001" + (pool == null ? "" : pool) + "\u0001" + wishTime;
    }

    private String trim(String value) {
        return value == null ? null : value.trim();
    }

    private String truncate(String value, int maxLength) {
        if (value == null) {
            return null;
        }
        return value.length() <= maxLength ? value : value.substring(0, maxLength);
    }

    private Integer clamp(Integer value, int min, int max, int defaultValue) {
        if (value == null) {
            return defaultValue;
        }
        return Math.max(min, Math.min(max, value));
    }

    private long clampLong(Long value, long min, long max, long defaultValue) {
        if (value == null) {
            return defaultValue;
        }
        return Math.max(min, Math.min(max, value));
    }
}
