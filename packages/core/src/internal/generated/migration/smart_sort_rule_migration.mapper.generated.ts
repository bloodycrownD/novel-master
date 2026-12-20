/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/smart-sort-rule-migration.mapper.xml 生成，勿手改。
 * namespace=smart_sort_rule_migration；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/migration
 */

export const SmartSortRuleMigrationSql = {
    countRuleIdColumn: `SELECT COUNT(*) AS n FROM pragma_table_info('smart_sort_rule') WHERE name = 'rule_id'
`,
    listLegacyRules: `SELECT rule_id AS ruleId, name, pattern, flags, capture_kind AS captureKind, description, enabled,
           sort_order AS sortOrder, created_at_ms AS createdAtMs, updated_at_ms AS updatedAtMs
      FROM smart_sort_rule
     ORDER BY sort_order ASC, rule_id ASC
`,
    insertMappedRule: `INSERT INTO smart_sort_rule_new (id, name, pattern, flags, capture_kind, description, enabled, sort_order,
    builtin, created_at_ms, updated_at_ms)
    VALUES (#{id}, #{name}, #{pattern}, #{flags}, #{captureKind}, #{description}, #{enabled}, #{sortOrder},
    #{builtin}, #{createdAtMs}, #{updatedAtMs})
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const SmartSortRuleMigrationSqlParams = {
    countRuleIdColumn: [],
    listLegacyRules: [],
    insertMappedRule: ["id", "name", "pattern", "flags", "captureKind", "description", "enabled", "sortOrder", "builtin", "createdAtMs", "updatedAtMs"],
} as const;
