/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/workplace-dir-rule.mapper.xml 生成，勿手改。
 * namespace=workplace_dir_rule；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/sql/workplace
 */

export const WorkplaceDirRuleSql = {
    upsertDirRule: `INSERT INTO workplace_dir_rule ( dir_path, rule_enabled, sort_field, sort_order, head_count, tail_count, fill_policy )
    VALUES ( #{dirPath}, #{ruleEnabled}, #{sortField}, #{sortOrder}, #{headCount}, #{tailCount},
    #{fillPolicy} )
    ON CONFLICT(dir_path) DO UPDATE
    SET rule_enabled = excluded.rule_enabled, sort_field = excluded.sort_field, sort_order = excluded.sort_order,
    head_count = excluded.head_count, tail_count = excluded.tail_count, fill_policy = excluded.fill_policy
`,
    batchUpsertDirRules: `INSERT INTO workplace_dir_rule ( dir_path, rule_enabled, sort_field, sort_order, head_count, tail_count, fill_policy )
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(dir_path) DO UPDATE
    SET rule_enabled = excluded.rule_enabled, sort_field = excluded.sort_field, sort_order = excluded.sort_order,
    head_count = excluded.head_count, tail_count = excluded.tail_count, fill_policy = excluded.fill_policy
`,
    findDirRule: `SELECT dir_path, rule_enabled, sort_field, sort_order, head_count, tail_count, fill_policy
    FROM workplace_dir_rule
    WHERE dir_path = #{dirPath}
`,
    listDirRulesUnderPrefix: `SELECT dir_path, rule_enabled, sort_field, sort_order, head_count, tail_count, fill_policy
    FROM workplace_dir_rule
    WHERE dir_path >= #{rootPath} AND dir_path < #{rangeEnd}
`,
    deleteRulesUnderPrefix: `DELETE
    FROM workplace_dir_rule
    WHERE dir_path >= #{rootPath} AND dir_path < #{rangeEnd}
`,
    renameRulesUnderPrefix: `UPDATE workplace_dir_rule
    SET dir_path = CASE WHEN dir_path = #{oldBase} THEN #{newBase} ELSE #{newBase} || substr(dir_path,
    length(#{oldBase}) + 1) END
    WHERE dir_path >= #{oldBase} AND dir_path < #{rangeEnd}
`,
} as const;

/** <sql id> 片段原样导出（供 base repository 的结构化拼装等非语句消费）。 */
export const WorkplaceDirRuleSqlFragments = {
    selectColumns: `dir_path, rule_enabled, sort_field, sort_order, head_count, tail_count, fill_policy
`,
    insertColumns: `( dir_path, rule_enabled, sort_field, sort_order, head_count, tail_count, fill_policy )
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const WorkplaceDirRuleSqlParams = {
    upsertDirRule: ["dirPath", "ruleEnabled", "sortField", "sortOrder", "headCount", "tailCount", "fillPolicy"],
    batchUpsertDirRules: [],
    findDirRule: ["dirPath"],
    listDirRulesUnderPrefix: ["rootPath", "rangeEnd"],
    deleteRulesUnderPrefix: ["rootPath", "rangeEnd"],
    renameRulesUnderPrefix: ["oldBase", "newBase", "rangeEnd"],
} as const;
