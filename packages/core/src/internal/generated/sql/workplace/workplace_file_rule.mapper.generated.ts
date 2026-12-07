/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/workplace-file-rule.mapper.xml 生成，勿手改。
 * namespace=workplace_file_rule；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/sql/workplace
 */

export const WorkplaceFileRuleSql = {
    upsertFileRule: `INSERT INTO workplace_file_rule (path, inclusion_mode)
    VALUES (#{path}, #{inclusionMode})
    ON CONFLICT(path) DO UPDATE
    SET inclusion_mode = excluded.inclusion_mode
`,
    batchUpsertFileRules: `INSERT INTO workplace_file_rule (path, inclusion_mode)
    VALUES (?, ?)
    ON CONFLICT(path) DO UPDATE
    SET inclusion_mode = excluded.inclusion_mode
`,
    findFileRule: `SELECT path, inclusion_mode
    FROM workplace_file_rule
    WHERE path = #{path}
`,
    listFileRulesUnderPrefix: `SELECT path, inclusion_mode
    FROM workplace_file_rule
    WHERE path >= #{rootPath} AND path < #{rangeEnd}
`,
    deleteRulesUnderPrefix: `DELETE
    FROM workplace_file_rule
    WHERE path >= #{rootPath} AND path < #{rangeEnd}
`,
    renameRulesUnderPrefix: `UPDATE workplace_file_rule
    SET path = CASE WHEN path = #{oldBase} THEN #{newBase} ELSE #{newBase} || substr(path,
    length(#{oldBase}) + 1) END
    WHERE path >= #{oldBase} AND path < #{rangeEnd}
`,
} as const;

/** <sql id> 片段原样导出（供 base repository 的结构化拼装等非语句消费）。 */
export const WorkplaceFileRuleSqlFragments = {
    selectColumns: `path, inclusion_mode
`,
    insertColumns: `(path, inclusion_mode)
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const WorkplaceFileRuleSqlParams = {
    upsertFileRule: ["path", "inclusionMode"],
    batchUpsertFileRules: [],
    findFileRule: ["path"],
    listFileRulesUnderPrefix: ["rootPath", "rangeEnd"],
    deleteRulesUnderPrefix: ["rootPath", "rangeEnd"],
    renameRulesUnderPrefix: ["oldBase", "newBase", "rangeEnd"],
} as const;
