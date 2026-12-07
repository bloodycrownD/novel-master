/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/skill-register.mapper.xml 生成，勿手改。
 * namespace=skill_register；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/sql/skills
 */

export const SkillRegisterSql = {
    listDisabledNames: `SELECT skill_name
    FROM skill_register
    WHERE scope_key = #{scopeKey} AND enabled = 0
    ORDER BY skill_name
`,
    listAllRows: `SELECT scope_key, skill_name, enabled
    FROM skill_register
    ORDER BY scope_key, skill_name
`,
    setEnabledUpdate: `UPDATE skill_register
    SET enabled = #{enabled}
    WHERE scope_key = #{scopeKey} AND skill_name = #{skillName}
`,
    setEnabledInsert: `INSERT OR REPLACE INTO skill_register (scope_key, skill_name, enabled)
    VALUES (#{scopeKey}, #{skillName}, #{enabled})
`,
    removeRow: `DELETE
    FROM skill_register
    WHERE scope_key = #{scopeKey} AND skill_name = #{skillName}
`,
    removeScope: `DELETE FROM skill_register WHERE scope_key = #{scopeKey}
`,
    removeAllScopesByName: `DELETE FROM skill_register WHERE skill_name = #{skillName}
`,
    renameByNameUpdate: `UPDATE OR IGNORE skill_register
    SET skill_name = #{to}
    WHERE skill_name = #{from}<if test="scopeKey != null"> AND scope_key = #{scopeKey}</if>
`,
    renameByNameDelete: `DELETE
    FROM skill_register
    WHERE skill_name = #{from}<if test="scopeKey != null"> AND scope_key = #{scopeKey}</if>
`,
    copyScopeRules: `INSERT OR IGNORE INTO skill_register (scope_key, skill_name, enabled) SELECT #{toScopeKey}, skill_name, enabled
    FROM skill_register
    WHERE scope_key = #{fromScopeKey}
`,
    moveRowInsert: `INSERT OR IGNORE INTO skill_register (scope_key, skill_name, enabled) SELECT #{toScopeKey}, skill_name, enabled
    FROM skill_register
    WHERE scope_key = #{fromScopeKey} AND skill_name = #{skillName}
`,
    moveRowDelete: `DELETE
    FROM skill_register
    WHERE scope_key = #{fromScopeKey} AND skill_name = #{skillName}
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const SkillRegisterSqlParams = {
    listDisabledNames: ["scopeKey"],
    listAllRows: [],
    setEnabledUpdate: ["enabled", "scopeKey", "skillName"],
    setEnabledInsert: ["scopeKey", "skillName", "enabled"],
    removeRow: ["scopeKey", "skillName"],
    removeScope: ["scopeKey"],
    removeAllScopesByName: ["skillName"],
    renameByNameUpdate: ["to", "from", "scopeKey"],
    renameByNameDelete: ["from", "scopeKey"],
    copyScopeRules: ["toScopeKey", "fromScopeKey"],
    moveRowInsert: ["toScopeKey", "fromScopeKey", "skillName"],
    moveRowDelete: ["fromScopeKey", "skillName"],
} as const;
