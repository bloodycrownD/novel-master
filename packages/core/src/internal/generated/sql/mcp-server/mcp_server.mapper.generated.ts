/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/mcp-server.mapper.xml 生成，勿手改。
 * namespace=mcp_server；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/sql/mcp-server
 */

export const McpServerSql = {
    queryByParams: `SELECT id, description, enabled, transport_type, url, auth_type, secret_ref, config_json, tools_json, created_at_ms, updated_at_ms FROM mcp_server
    <where>
      <if test="id != null"> AND id = #{id}</if>
      <if test="ids != null and ids.length != 0"> AND id IN <foreach collection="ids" item="v" in="json"> </foreach></if>
      <if test="enabled != null"> AND enabled = #{enabled}</if>
    </where>
    ORDER BY created_at_ms
`,
    insert: `INSERT INTO mcp_server (id, description, enabled, transport_type, url, auth_type, secret_ref, config_json, tools_json, created_at_ms, updated_at_ms)
    VALUES ( #{id}, #{description}, #{enabled}, #{transportType}, #{url}, #{authType}, #{secretRef}, #{configJson}, #{toolsJson}, #{createdAtMs}, #{updatedAtMs} )
`,
    updateByParams: `UPDATE mcp_server
    <trim prefix="SET " suffixOverrides=",">
      <if test="description !== undefined">description = #{description},</if>
      <if test="enabled !== undefined">enabled = #{enabled},</if>
      <if test="transportType !== undefined">transport_type = #{transportType},</if>
      <if test="url !== undefined">url = #{url},</if>
      <if test="authType != null">auth_type = #{authType}, secret_ref = #{secretRef},</if>
      <if test="configJson !== undefined">config_json = #{configJson},</if>
      <if test="toolsJson !== undefined">tools_json = #{toolsJson},</if>
      <if test="updatedAtMs !== undefined">updated_at_ms = #{updatedAtMs},</if>
    </trim>
    WHERE id = #{id}
`,
    deleteByParams: `DELETE FROM mcp_server
    <where>
      <if test="id != null"> AND id = #{id}</if>
      <if test="ids != null and ids.length != 0"> AND id IN <foreach collection="ids" item="v" in="json"> </foreach></if>
    </where>
`,
    dumpBackupRows: `SELECT * FROM mcp_server
`,
    backupRestoreColumns: `SELECT name FROM pragma_table_info('mcp_server')
`,
    backupRestoreRows: `INSERT INTO mcp_server (<foreach collection="columns" item="c" separator=", ">\${c}</foreach>) VALUES (<foreach collection="columns" item="c" separator=", ">?</foreach>)
`,
    scrubBackupRows: `DELETE FROM <if test="alias">\${alias}.</if>mcp_server
`,
} as const;

/** <sql id> 片段原样导出（供 base repository 的结构化拼装等非语句消费）。 */
export const McpServerSqlFragments = {
    selectColumns: `id, description, enabled, transport_type, url, auth_type, secret_ref, config_json, tools_json, created_at_ms, updated_at_ms
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const McpServerSqlParams = {
    queryByParams: ["id", "enabled"],
    insert: ["id", "description", "enabled", "transportType", "url", "authType", "secretRef", "configJson", "toolsJson", "createdAtMs", "updatedAtMs"],
    updateByParams: ["description", "enabled", "transportType", "url", "authType", "secretRef", "configJson", "toolsJson", "updatedAtMs", "id"],
    deleteByParams: ["id"],
    dumpBackupRows: [],
    backupRestoreColumns: [],
    backupRestoreRows: [],
    scrubBackupRows: [],
} as const;
