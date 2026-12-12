package com.southair.genshin.module.wish;

import com.southair.genshin.common.BusinessException;
import com.southair.genshin.common.GameType;
import com.southair.genshin.common.PageResult;
import com.southair.genshin.common.UidRegion;
import com.southair.genshin.module.wish.dto.CollectionItemVO;
import com.southair.genshin.module.wish.dto.WishBatchRequest;
import com.southair.genshin.module.wish.dto.WishImportResult;
import com.southair.genshin.module.wish.dto.WishRequest;
import com.southair.genshin.module.sync.SyncTombstone;
import com.southair.genshin.module.sync.SyncTombstoneRepository;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Service
public class WishService {

    private static final int MAX_PAGE_SIZE = 50;
    private static final int MAX_IMPORT_RECORDS = 2000;

    private final WishRecordRepository repository;
    private final SyncTombstoneRepository tombstoneRepository;
    private final WishPitySnapshotRepository pitySnapshotRepository;

    public WishService(WishRecordRepository repository, SyncTombstoneRepository tombstoneRepository,
                       WishPitySnapshotRepository pitySnapshotRepository) {
        this.repository = repository;
        this.tombstoneRepository = tombstoneRepository;
        this.pitySnapshotRepository = pitySnapshotRepository;
    }

    @Transactional(readOnly = true)
    public PageResult<WishRecord> page(Long userId, String game, String pool, int page, int size) {
        return page(userId, game, pool, page, size, null);
    }

    @Transactional(readOnly = true)
    public PageResult<WishRecord> page(Long userId, String game, String pool, int page, int size,
                                       Integer rarity) {
        return page(userId, game, pool, page, size, rarity, null, null, null, null);
    }

    /**
     * 抽卡记录分页：支持卡池、星级、UID、名称关键词与时间范围筛选。
     */
    @Transactional(readOnly = true)
    public PageResult<WishRecord> page(Long userId, String game, String pool, int page, int size,
                                       Integer rarity, String uid, String keyword,
                                       LocalDateTime start, LocalDateTime end) {
        String gameKey = GameType.normalize(game);
        Pageable pageable = PageRequest.of(Math.max(page - 1, 0), normalizeSize(size),
                Sort.by(Sort.Direction.DESC, "wishTime").and(Sort.by(Sort.Direction.DESC, "id")));
        Page<WishRecord> result = repository.search(
                userId, gameKey,
                StringUtils.hasText(pool) ? pool.trim() : null,
                rarity,
                StringUtils.hasText(uid) ? uid.trim() : null,
                StringUtils.hasText(keyword) ? keyword.trim() : null,
                start, end, pageable);
        return PageResult.of(result);
    }

    /** 收藏图鉴：按名称 / 类型 / 星级聚合全部记录的数量。 */
    @Transactional(readOnly = true)
    public List<CollectionItemVO> collection(Long userId, String game) {
        String gameKey = GameType.normalize(game);
        List<WishRecord> records = repository.findByUserIdAndGameOrderByWishTimeAsc(userId, gameKey);
        Map<String, CollectionItemVO> grouped = new LinkedHashMap<>();
        for (WishRecord record : records) {
            String name = record.getItemName();
            String type = record.getItemType();
            Integer rarity = record.getRarity();
            if (!StringUtils.hasText(name) || rarity == null) {
                continue;
            }
            String key = name + '\u0000' + type + '\u0000' + rarity;
            CollectionItemVO item = grouped.get(key);
            if (item == null) {
                item = new CollectionItemVO();
                item.setItemName(name);
                item.setItemType(type);
                item.setRarity(rarity);
                item.setCount(0);
                grouped.put(key, item);
            }
            item.setCount(item.getCount() + 1);
        }
        List<CollectionItemVO> result = new ArrayList<>(grouped.values());
        result.sort(Comparator
                .comparing(CollectionItemVO::getRarity, Comparator.reverseOrder())
                .thenComparing(CollectionItemVO::getCount, Comparator.reverseOrder())
                .thenComparing(CollectionItemVO::getItemName));
        return result;
    }

    @Transactional(readOnly = true)
    public WishRecord get(Long userId, Long id) {
        return findOwned(userId, id);
    }

    @Transactional
    public WishRecord create(Long userId, String game, WishRequest request) {
        WishRecord record = new WishRecord();
        record.setUserId(userId);
        record.setGame(GameType.normalize(game));
        apply(record, request);
        if (!StringUtils.hasText(record.getUid())) {
            record.setUid(GameType.profileUid(record.getGame()));
        }
        if (record.getWishTime() == null) {
            record.setWishTime(LocalDateTime.now());
        }
        record.setClientUid(newClientUid());
        record.setEditedAt(System.currentTimeMillis());
        return repository.save(record);
    }

    /**
     * 批量编辑已有记录，每条请求必须带 id。
     */
    @Transactional
    public List<WishRecord> updateBatch(Long userId, WishBatchRequest request) {
        List<WishRecord> updated = new ArrayList<>();
        for (WishRequest item : request.getRecords()) {
            if (item.getId() == null) {
                throw new BusinessException("批量编辑缺少记录 ID");
            }
            updated.add(update(userId, item.getId(), item));
        }
        return updated;
    }

    @Transactional
    public WishRecord update(Long userId, Long id, WishRequest request) {
        WishRecord record = findOwned(userId, id);
        apply(record, request);
        if (!StringUtils.hasText(record.getUid())) {
            record.setUid(GameType.profileUid(record.getGame()));
        }
        if (record.getWishTime() == null) {
            record.setWishTime(LocalDateTime.now());
        }
        record.setEditedAt(System.currentTimeMillis());
        return repository.save(record);
    }

    @Transactional
    public void delete(Long userId, Long id) {
        WishRecord record = findOwned(userId, id);
        writeTombstone(userId, record);
        repository.delete(record);
    }

    /** 批量删除：逐条校验归属，任一不属于当前用户则整体回滚。 */
    @Transactional
    public void deleteBatch(Long userId, List<Long> ids) {
        if (ids == null || ids.isEmpty()) {
            throw new BusinessException("未选择要删除的记录");
        }
        for (Long id : ids) {
            WishRecord record = findOwned(userId, id);
            writeTombstone(userId, record);
            repository.delete(record);
        }
    }

    /**
     * 为删除的记录写入墓碑，避免其他端用旧数据把它同步回来。
     */
    public void writeTombstone(Long userId, WishRecord record) {
        String clientUid = record.getClientUid();
        if (!StringUtils.hasText(clientUid)) {
            return;
        }
        SyncTombstone tombstone = tombstoneRepository
                .findFirstByUserIdAndGameAndClientUid(userId, record.getGame(), clientUid)
                .orElseGet(SyncTombstone::new);
        tombstone.setUserId(userId);
        tombstone.setGame(record.getGame());
        tombstone.setClientUid(clientUid);
        tombstone.setEditedAt(System.currentTimeMillis());
        tombstoneRepository.save(tombstone);
    }

    @Transactional(readOnly = true)
    public List<WishRecord> exportAll(Long userId, String game) {
        return exportAll(userId, game, null);
    }

    @Transactional(readOnly = true)
    public List<WishRecord> exportAll(Long userId, String game, String uid) {
        String gameKey = GameType.normalize(game);
        List<WishRecord> records = repository.findByUserIdAndGameOrderByWishTimeAsc(userId, gameKey);
        if (!StringUtils.hasText(uid)) {
            return records;
        }
        String value = uid.trim();
        List<WishRecord> filtered = new ArrayList<>();
        for (WishRecord record : records) {
            if (value.equals(record.getUid())) {
                filtered.add(record);
            }
        }
        return filtered;
    }

    /** 当前账号出现过的 UID 列表。 */
    @Transactional(readOnly = true)
    public List<String> uids(Long userId, String game) {
        return repository.listUids(userId, GameType.normalize(game));
    }

    /**
     * 当前账号出现过的 UID 及其区服、记录数，用于抽卡页 UID 筛选。
     * 区服由 UID 首位推断，不额外落库。
     */
    @Transactional(readOnly = true)
    public List<Map<String, Object>> accounts(Long userId, String game) {
        String gameKey = GameType.normalize(game);
        List<WishRecord> records = repository.findByUserIdAndGameOrderByWishTimeAsc(userId, gameKey);
        Map<String, Integer> counts = new LinkedHashMap<>();
        for (WishRecord record : records) {
            String uid = StringUtils.hasText(record.getUid()) ? record.getUid().trim() : "";
            if (!uid.isEmpty()) {
                counts.merge(uid, 1, Integer::sum);
            }
        }
        List<Map<String, Object>> result = new ArrayList<>();
        for (Map.Entry<String, Integer> entry : counts.entrySet()) {
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("uid", entry.getKey());
            item.put("region", UidRegion.regionOf(entry.getKey(), gameKey));
            item.put("count", entry.getValue());
            result.add(item);
        }
        result.sort(Comparator.comparing(item -> String.valueOf(item.get("uid"))));
        return result;
    }

    /**
     * 导入预演：与真实导入使用同一套规则，只统计不写入。
     */
    @Transactional(readOnly = true)
    public WishImportResult previewRecords(Long userId, String game, List<WishRecord> records, String mode) {
        WishImportResult result = doImport(userId, game, records, mode, MAX_IMPORT_RECORDS, false, null);
        result.setPreview(true);
        return result;
    }

    /**
     * 导入抽卡记录。
     *
     * <p>只记录四星角色与五星物品：三星物品、四星武器 / 光锥在导入时直接忽略。
     * merge 模式下按「UID + 名称 + 卡池 + 时间」判重。</p>
     */
    @Transactional
    public WishImportResult importRecords(Long userId, String game, List<WishRecord> records, String mode) {
        return importRecords(userId, game, records, mode, MAX_IMPORT_RECORDS);
    }

    /**
     * 带条数上限的导入。抽卡链接可能包含账号全部历史，需要比文件导入更大的上限。
     */
    @Transactional
    public WishImportResult importRecords(Long userId, String game, List<WishRecord> records, String mode,
                                          int limit) {
        return doImport(userId, game, records, mode, limit, true, null);
    }

    /**
     * 带「各卡池当前保底」快照的导入：链接导入会把被过滤掉的三星 / 四星武器也算进去，
     * 让统计页的已垫与游戏内计数一致。
     */
    @Transactional
    public WishImportResult importRecords(Long userId, String game, List<WishRecord> records, String mode,
                                          int limit, Map<String, Integer> pitySnapshot) {
        return doImport(userId, game, records, mode, limit, true, pitySnapshot);
    }

    private WishImportResult doImport(Long userId, String game, List<WishRecord> records, String mode,
                                      int limit, boolean save, Map<String, Integer> pitySnapshot) {
        if (records == null || records.isEmpty()) {
            throw new BusinessException("没有可导入的抽卡记录");
        }
        if (records.size() > limit) {
            throw new BusinessException("单次导入最多 " + limit + " 条抽卡记录");
        }

        String gameKey = GameType.normalize(game);
        boolean replace = "replace".equalsIgnoreCase(mode);
        List<WishRecord> existing = repository.findByUserIdAndGameOrderByWishTimeAsc(userId, gameKey);
        if (replace && save) {
            for (WishRecord record : existing) {
                writeTombstone(userId, record);
            }
            repository.deleteAll(existing);
        }

        WishImportResult result = new WishImportResult();
        result.setMode(replace ? "replace" : "merge");
        result.setTotal(records.size());

        Map<String, Integer> existingCounts = new HashMap<>();
        /* 指针 → 该记录的当前去重键：链接导入的 gacha-<id>、UIGF 的 uigf-<id> 或手动记录的 UUID */
        Map<String, String> existingPointers = new HashMap<>();
        if (!replace) {
            for (WishRecord saved : existing) {
                String savedKey = recordKey(saved.getUid(), saved.getItemName(), saved.getPool(),
                        saved.getWishTime());
                existingCounts.merge(savedKey, 1, Integer::sum);
                String pointer = truncate(trim(saved.getClientUid()), 64);
                if (StringUtils.hasText(pointer)) {
                    existingPointers.put(pointer, savedKey);
                }
            }
        }

        Map<String, Integer> seen = new HashMap<>();
        /* 按真实抽卡顺序写入，让自增 id 与时间一致：同秒十连在后面的统计里才能正确取到「最新一条」 */
        List<WishRecord> ordered = new ArrayList<>(records);
        ordered.sort(WishRecord::compareChronologically);
        for (WishRecord source : ordered) {
            int rarity = clamp(source.getRarity(), 1, 5, 3);
            if (!isRecordable(rarity, trim(source.getItemType()))) {
                result.setFiltered(result.getFiltered() + 1);
                continue;
            }
            String itemName = normalizeItemName(source.getItemName(), rarity);
            String pool = trim(source.getPool());
            String uid = truncate(trim(source.getUid()), 32);
            LocalDateTime wishTime = source.getWishTime() == null ? LocalDateTime.now() : source.getWishTime();
            String key = recordKey(uid, itemName, pool, wishTime);
            String pointer = truncate(trim(source.getClientUid()), 64);

            int seenCount = seen.containsKey(key) ? seen.get(key) : 0;
            if (!replace && StringUtils.hasText(pointer)) {
                String existingKey = existingPointers.get(pointer);
                if (existingKey != null) {
                    /* 同一条原始记录再次出现：用户即使改过抽数 / 名称 / 时间，也按指针判重，不再重复导入 */
                    if (existingKey.equals(key)) {
                        seen.put(key, seenCount + 1);
                    }
                    result.setSkipped(result.getSkipped() + 1);
                    continue;
                }
            }
            int available = existingCounts.containsKey(key) ? existingCounts.get(key) : 0;
            if (!replace && available > seenCount) {
                result.setSkipped(result.getSkipped() + 1);
                seen.put(key, seenCount + 1);
                continue;
            }

            if (save) {
                WishRecord saved = repository.save(
                        toRecord(userId, gameKey, source, itemName, pool, rarity, wishTime));
                if (StringUtils.hasText(saved.getClientUid())) {
                    existingPointers.put(saved.getClientUid().trim(), key);
                }
                // 导入的记录重新出现时，清除同 clientUid 的旧墓碑
                tombstoneRepository.deleteByUserIdAndGameAndClientUid(
                        userId, gameKey, saved.getClientUid());
            } else if (StringUtils.hasText(pointer)) {
                existingPointers.put(pointer, key);
            }
            result.setImported(result.getImported() + 1);
            seen.put(key, seenCount + 1);
        }
        if (save) {
            savePitySnapshot(userId, gameKey, pitySnapshot, replace);
            if (!GameType.isStarRail(gameKey)) {
                recomputeCapturingRadiance(userId, gameKey);
            }
        }
        return result;
    }

    /**
     * 按角色活动池五星序列自动判定「捕获明光」触发，并写回 captureTriggered。
     * 链接 / UIGF / 备份导入都会走到这里，不再依赖手动勾选。
     */
    private void recomputeCapturingRadiance(Long userId, String game) {
        List<WishRecord> fives = new ArrayList<>(repository
                .findByUserIdAndGameAndPoolAndRarityOrderByWishTimeAscIdAsc(
                        userId, game, "角色活动", 5));
        fives.sort(WishRecord::compareChronologically);
        CapturingRadiance.Result radiance = CapturingRadiance.compute(fives);
        for (int i = 0; i < fives.size(); i++) {
            WishRecord record = fives.get(i);
            // 只补写自动判定出的触发；已手动标记的记录保留，避免被导入覆盖
            if (radiance.isTriggered(i) && !Boolean.TRUE.equals(record.getCaptureTriggered())) {
                record.setCaptureTriggered(Boolean.TRUE);
                repository.save(record);
            }
        }
    }

    /**
     * 保存各卡池当前保底快照。覆盖导入会先清空旧快照；
     * 没有快照的导入（CSV / JSON 备份）保持记录推导，不做改动。
     */
    private void savePitySnapshot(Long userId, String game, Map<String, Integer> snapshot, boolean replace) {
        if (replace) {
            pitySnapshotRepository.deleteByUserIdAndGame(userId, game);
        }
        if (snapshot == null || snapshot.isEmpty()) {
            return;
        }
        long now = System.currentTimeMillis();
        Map<String, WishPitySnapshot> existing = new HashMap<>();
        for (WishPitySnapshot item : pitySnapshotRepository.findByUserIdAndGame(userId, game)) {
            existing.put(item.getPool(), item);
        }
        for (Map.Entry<String, Integer> entry : snapshot.entrySet()) {
            String pool = entry.getKey();
            if (!StringUtils.hasText(pool) || entry.getValue() == null) {
                continue;
            }
            WishPitySnapshot item = existing.get(pool);
            if (item == null) {
                item = new WishPitySnapshot();
                item.setUserId(userId);
                item.setGame(game);
                item.setPool(pool.trim());
            }
            item.setPityCount(Math.max(0, entry.getValue()));
            item.setUpdatedAt(now);
            pitySnapshotRepository.save(item);
        }
    }

    /**
     * 记录规则：三星物品不再记录；四星只记录角色；五星记录角色与武器 / 光锥。
     */
    public static boolean isRecordable(Integer rarity, String itemType) {
        if (rarity == null) {
            return false;
        }
        if (rarity >= 5) {
            return true;
        }
        return rarity == 4 && "角色".equals(itemType);
    }

    /**
     * 缺名称时按星级给出默认名称（沿用历史数据的命名）。
     */
    public static String normalizeItemName(String name, Integer rarity) {
        String trimmed = name == null ? null : name.trim();
        if (StringUtils.hasText(trimmed)) {
            return trimmed.length() <= 64 ? trimmed : trimmed.substring(0, 64);
        }
        int value = rarity == null ? 3 : rarity;
        if (value >= 5) {
            return "五星物品";
        }
        if (value == 4) {
            return "四星物品";
        }
        return "三星物品";
    }

    private WishRecord toRecord(Long userId, String game, WishRecord source, String itemName, String pool,
                                int rarity, LocalDateTime wishTime) {
        WishRecord target = new WishRecord();
        target.setUserId(userId);
        target.setGame(game);
        target.setItemName(itemName);
        target.setItemType(truncate(trim(source.getItemType()), 16));
        target.setPool(truncate(pool, 16));
        target.setRarity(rarity);
        target.setIsUp(source.getIsUp() == null ? Boolean.FALSE : source.getIsUp());
        target.setPityCount(clamp(source.getPityCount(), 1, 90, 1));
        target.setWishTime(wishTime);
        target.setNote(truncate(trim(source.getNote()), 255));
        target.setCaptureTriggered(Boolean.TRUE.equals(source.getCaptureTriggered()));
        String uid = trim(source.getUid());
        // 抽卡链接通常不带 uid 参数，此时回退到当前档案 UID（不能对 null 调 isEmpty）
        if (!StringUtils.hasText(uid)) {
            uid = GameType.profileUid(game);
        }
        target.setUid(truncate(uid, 32));
        target.setClientUid(StringUtils.hasText(source.getClientUid())
                ? truncate(source.getClientUid().trim(), 64)
                : newClientUid());
        target.setEditedAt(source.getEditedAt() != null ? source.getEditedAt() : System.currentTimeMillis());
        return target;
    }

    private String newClientUid() {
        return UUID.randomUUID().toString();
    }

    private WishRecord findOwned(Long userId, Long id) {
        WishRecord record = repository.findById(id)
                .orElseThrow(() -> new BusinessException(404, "抽卡记录不存在"));
        if (!record.getUserId().equals(userId)) {
            throw new BusinessException(403, "无权操作该记录");
        }
        return record;
    }

    private void apply(WishRecord record, WishRequest request) {
        int rarity = request.getRarity() == null ? 3 : request.getRarity();
        record.setItemName(normalizeItemName(request.getItemName(), rarity));
        record.setItemType(request.getItemType());
        record.setPool(request.getPool());
        record.setRarity(rarity);
        record.setIsUp(request.getIsUp() == null ? Boolean.FALSE : request.getIsUp());
        record.setPityCount(request.getPityCount() == null ? 1 : request.getPityCount());
        record.setWishTime(request.getWishTime());
        record.setNote(request.getNote());
        // 未传该字段时（如批量编辑）保留原值；新建记录则为 false
        if (request.getCaptureTriggered() != null) {
            record.setCaptureTriggered(request.getCaptureTriggered());
        } else if (record.getCaptureTriggered() == null) {
            record.setCaptureTriggered(Boolean.FALSE);
        }
    }

    private String recordKey(String uid, String itemName, String pool, LocalDateTime wishTime) {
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

    private int normalizeSize(int size) {
        if (size <= 0) {
            return 10;
        }
        return Math.min(size, MAX_PAGE_SIZE);
    }
}
