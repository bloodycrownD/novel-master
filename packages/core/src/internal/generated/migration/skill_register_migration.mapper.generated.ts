/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/skill-register-v1.mapper.xml 生成，勿手改。
 * namespace=skill_register_migration；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/migration
 */

export const SkillRegisterMigrationSql = {
    countOldTable: `SELECT COUNT(*) AS n FROM sqlite_master
    WHERE type = 'table' AND name = 'skill_disabled_rule'
`,
    countRegisterTable: `SELECT COUNT(*) AS n FROM sqlite_master
    WHERE type = 'table' AND name = 'skill_register'
`,
    listOldDisabledRows: `SELECT scope_key AS scopeKey, skill_name AS skillName
    FROM skill_disabled_rule
    ORDER BY scope_key, skill_name
`,
    insertRegisterRows: `INSERT OR IGNORE INTO skill_register (scope_key, skill_name, enabled) VALUES <foreach collection="rows" item="row" separator=",">(?, ?, ?)</foreach>
`,
    countOldRows: `SELECT COUNT(*) AS n FROM skill_disabled_rule
`,
    countRegisterRows: `SELECT COUNT(*) AS n FROM skill_register
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const SkillRegisterMigrationSqlParams = {
    countOldTable: [],
    countRegisterTable: [],
    listOldDisabledRows: [],
    insertRegisterRows: [],
    countOldRows: [],
    countRegisterRows: [],
} as const;
