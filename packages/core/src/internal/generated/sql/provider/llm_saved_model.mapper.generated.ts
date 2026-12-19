/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/model.mapper.xml 生成，勿手改。
 * namespace=llm_saved_model；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/sql/provider
 */

export const LlmSavedModelSql = {
    queryByParams: `SELECT id, provider_id, vendor_model_id, model_name, settings_json, enabled, created_at_ms, updated_at_ms
    FROM llm_saved_model
    <where>
      <if test="id != null"> AND id = #{id}</if>
      <if test="ids != null and ids.length != 0"> AND id IN <foreach collection="ids" item="v" in="json"> </foreach></if>
      <if test="providerId != null"> AND provider_id = #{providerId}</if>
      <if test="providerIds != null and providerIds.length != 0"> AND provider_id IN <foreach collection="providerIds" item="v" in="json"> </foreach></if>
      <if test="enabled != null"> AND enabled = #{enabled}</if>
      <if test="modelName != null"> AND model_name = #{modelName}</if>
    </where>
    ORDER BY vendor_model_id, model_name
`,
    insert: `INSERT INTO llm_saved_model (id, provider_id, vendor_model_id, model_name, settings_json, enabled, created_at_ms, updated_at_ms)
    VALUES ( #{id}, #{providerId}, #{vendorModelId}, #{modelName}, #{settingsJson}, #{enabled}, #{createdAtMs}, #{updatedAtMs} )
`,
    updateByParams: `UPDATE llm_saved_model
    <trim prefix="SET " suffixOverrides=",">
      <if test="modelName !== undefined">model_name = #{modelName},</if>
      <if test="settingsJson !== undefined">settings_json = #{settingsJson},</if>
      <if test="enabled !== undefined">enabled = #{enabled},</if>
      <if test="updatedAtMs !== undefined">updated_at_ms = #{updatedAtMs},</if>
    </trim>
    WHERE id = #{id}
`,
    deleteByParams: `DELETE FROM llm_saved_model
    <where>
      <if test="id != null"> AND id = #{id}</if>
      <if test="ids != null and ids.length != 0"> AND id IN <foreach collection="ids" item="v" in="json"> </foreach></if>
      <if test="providerId != null"> AND provider_id = #{providerId}</if>
      <if test="providerIds != null and providerIds.length != 0"> AND provider_id IN <foreach collection="providerIds" item="v" in="json"> </foreach></if>
    </where>
`,
    dumpBackupRows: `SELECT * FROM llm_saved_model
`,
    backupRestoreColumns: `SELECT name FROM pragma_table_info('llm_saved_model')
`,
    backupRestoreRows: `INSERT INTO llm_saved_model (<foreach collection="columns" item="c" separator=", ">\${c}</foreach>) VALUES (<foreach collection="columns" item="c" separator=", ">?</foreach>)
`,
    scrubBackupRows: `DELETE FROM <if test="alias">\${alias}.</if>llm_saved_model
`,
} as const;

/** <sql id> 片段原样导出（供 base repository 的结构化拼装等非语句消费）。 */
export const LlmSavedModelSqlFragments = {
    selectColumns: `id, provider_id, vendor_model_id, model_name, settings_json, enabled, created_at_ms, updated_at_ms
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const LlmSavedModelSqlParams = {
    queryByParams: ["id", "providerId", "enabled", "modelName"],
    insert: ["id", "providerId", "vendorModelId", "modelName", "settingsJson", "enabled", "createdAtMs", "updatedAtMs"],
    updateByParams: ["modelName", "settingsJson", "enabled", "updatedAtMs", "id"],
    deleteByParams: ["id", "providerId"],
    dumpBackupRows: [],
    backupRestoreColumns: [],
    backupRestoreRows: [],
    scrubBackupRows: [],
} as const;
