package com.southair.genshin.module.wish;

import com.southair.genshin.module.wish.dto.WishImportResult;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;

import java.time.LocalDateTime;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;

/**
 * 抽卡链接导入落库回归测试：链接里没有 uid 参数时，记录仍应写入。
 */
@SpringBootTest(properties = {
        "spring.datasource.url=jdbc:h2:mem:wish-import;MODE=MySQL;DB_CLOSE_DELAY=-1",
        "app.jwt.secret=0123456789abcdef0123456789abcdef",
        "app.mihoyo.auto-check-initial-delay-ms=3600000"
})
class WishLinkImportSaveTest {

    @Autowired
    private WishService wishService;

    @Autowired
    private WishRecordRepository repository;

    @Test
    void recordWithoutUidIsPersisted() {
        WishRecord record = new WishRecord();
        record.setItemName("白术");
        record.setRarity(5);
        record.setItemType("角色");
        record.setPool("角色活动");
        record.setIsUp(Boolean.TRUE);
        record.setPityCount(23);
        record.setWishTime(LocalDateTime.of(2026, 10, 1, 12, 0));
        record.setClientUid("gacha-1700000000000000001");
        // 抽卡链接通常不带 uid 参数
        record.setUid(null);

        Map<String, Integer> pity = new HashMap<>();
        pity.put("角色活动", 23);
        WishImportResult result = wishService.importRecords(
                7L, "genshin", Collections.singletonList(record), "merge", 20000, pity);

        assertEquals(1, result.getImported());
        List<WishRecord> saved = repository.findByUserIdAndGameOrderByWishTimeAsc(7L, "genshin");
        assertEquals(1, saved.size());
        assertEquals("白术", saved.get(0).getItemName());
    }
}
