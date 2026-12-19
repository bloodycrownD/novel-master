/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/provider.mapper.xml 生成，勿手改。
 * namespace=llm_provider；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/sql/provider
 */

export const LlmProviderSql = {
    queryByParams: `SELECT id, builtin_key, protocol, base_url, display_name, secret_ref, headers_json, body_params_json, is_builtin, created_at_ms, updated_at_ms FROM llm_provider
    <where>
      <if test="id != null"> AND id = #{id}</if>
      <if test="builtinKey != null"> AND builtin_key = #{builtinKey}</if>
    </where>
    ORDER BY id
`,
    insert: `INSERT INTO llm_provider (id, builtin_key, protocol, base_url, display_name, secret_ref, headers_json, body_params_json, is_builtin, created_at_ms, updated_at_ms)
    VALUES ( #{id}, #{builtinKey}, #{protocol}, #{baseUrl}, #{displayName}, #{secretRef}, #{headersJson},
    #{bodyParamsJson}, #{isBuiltin}, #{createdAtMs}, #{updatedAtMs} )
`,
    updateById: `UPDATE llm_provider
    <trim prefix="SET " suffixOverrides=",">
      <if test="protocol !== undefined">protocol = #{protocol},</if>
      <if test="baseUrl !== undefined">base_url = #{baseUrl},</if>
      <if test="displayName !== undefined">display_name = #{displayName},</if>
      <if test="secretRef !== undefined">secret_ref = #{secretRef},</if>
      <if test="headersJson !== undefined">headers_json = #{headersJson},</if>
      <if test="bodyParamsJson !== undefined">body_params_json = #{bodyParamsJson},</if>
      <if test="updatedAtMs !== undefined">updated_at_ms = #{updatedAtMs},</if>
    </trim>
    WHERE id = #{id}
`,
    deleteById: `DELETE FROM llm_provider WHERE id = #{id}
`,
    seedBuiltin: `INSERT INTO llm_provider ( id, builtin_key, protocol, base_url, display_name, secret_ref, headers_json, is_builtin,
    created_at_ms, updated_at_ms ) SELECT #{id}, #{builtinKey}, #{protocol}, #{baseUrl}, #{displayName}, NULL, '{}', 1,
    #{now}, #{now}
    WHERE NOT EXISTS (SELECT 1
    FROM llm_provider
    WHERE builtin_key = #{builtinKey})
`,
    dumpBackupRows: `SELECT * FROM llm_provider
`,
    backupRestoreColumns: `SELECT name FROM pragma_table_info('llm_provider')
`,
    backupRestoreRows: `INSERT INTO llm_provider (<foreach collection="columns" item="c" separator=", ">\${c}</foreach>) VALUES (<foreach collection="columns" item="c" separator=", ">?</foreach>)
`,
    scrubBackupRows: `DELETE FROM <if test="alias">\${alias}.</if>llm_provider
`,
} as const;

/** <sql id> 片段原样导出（供 base repository 的结构化拼装等非语句消费）。 */
export const LlmProviderSqlFragments = {
    selectColumns: `id, builtin_key, protocol, base_url, display_name, secret_ref, headers_json, body_params_json, is_builtin, created_at_ms, updated_at_ms
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const LlmProviderSqlParams = {
    queryByParams: ["id", "builtinKey"],
    insert: ["id", "builtinKey", "protocol", "baseUrl", "displayName", "secretRef", "headersJson", "bodyParamsJson", "isBuiltin", "createdAtMs", "updatedAtMs"],
    updateById: ["protocol", "baseUrl", "displayName", "secretRef", "headersJson", "bodyParamsJson", "updatedAtMs", "id"],
    deleteById: ["id"],
    seedBuiltin: ["id", "builtinKey", "protocol", "baseUrl", "displayName", "now"],
    dumpBackupRows: [],
    backupRestoreColumns: [],
    backupRestoreRows: [],
    scrubBackupRows: [],
} as const;
