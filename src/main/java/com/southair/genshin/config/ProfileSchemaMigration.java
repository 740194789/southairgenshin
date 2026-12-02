package com.southair.genshin.config;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * 多 UID 档案迁移：档案键形如 <code>genshin#100000000</code>，比旧游戏名更长。
 *
 * <p>Hibernate 的 ddl-auto=update 只补列不修改已有列长度，这里统一把 game 列扩到 32。
 * 全新数据库执行失败可忽略。</p>
 */
@Component
public class ProfileSchemaMigration implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(ProfileSchemaMigration.class);

    private final JdbcTemplate jdbcTemplate;

    public ProfileSchemaMigration(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    @Override
    public void run(ApplicationArguments args) {
        widenGameColumn("t_wish_record");
        widenGameColumn("t_account_resource");
        widenGameColumn("t_wish_pity");
        widenGameColumn("t_sync_tombstone");
        widenGameColumn("t_mihoyo_binding");
    }

    private void widenGameColumn(String table) {
        try {
            jdbcTemplate.execute("alter table " + table + " alter column game varchar(32)");
        } catch (Exception h2Error) {
            try {
                jdbcTemplate.execute("alter table " + table + " modify column game varchar(32)");
            } catch (Exception ignored) {
                // 表不存在或列已经是目标长度
                log.debug("调整 {} 的 game 列长度失败（可忽略）：{}", table, h2Error.getMessage());
            }
        }
    }
}
