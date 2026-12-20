/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/website-site.mapper.xml 生成，勿手改。
 * namespace=website_site；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/sql/website
 */

export const WebsiteSiteSql = {
    queryByParams: `SELECT id, display_name, description, enabled, auth_type, config_json, request_json, created_at_ms, updated_at_ms FROM web_site
    <where>
      <if test="ids != null and ids.length != 0"> AND id IN <foreach collection="ids" item="v" in="json"> </foreach></if>
      <if test="enabled != null"> AND enabled = #{enabled}</if>
    </where>
    ORDER BY created_at_ms
`,
    insert: `INSERT INTO web_site (id, display_name, description, enabled, auth_type, config_json, request_json, created_at_ms, updated_at_ms)
    VALUES ( #{id}, #{displayName}, #{description}, #{enabled}, #{authType}, #{configJson}, #{requestJson}, #{createdAtMs}, #{updatedAtMs} )
`,
    updateByParams: `UPDATE web_site
    <trim prefix="SET " suffixOverrides=",">
      <if test="displayName !== undefined">display_name = #{displayName},</if>
      <if test="description !== undefined">description = #{description},</if>
      <if test="enabled !== undefined">enabled = #{enabled},</if>
      <if test="authType !== undefined">auth_type = #{authType},</if>
      <if test="configJson !== undefined">config_json = #{configJson},</if>
      <if test="requestJson !== undefined">request_json = #{requestJson},</if>
      <if test="updatedAtMs !== undefined">updated_at_ms = #{updatedAtMs},</if>
    </trim>
    WHERE id = #{id}
`,
    deleteByParams: `DELETE FROM web_site
    <where>
      <if test="id != null"> AND id = #{id}</if>
      <if test="ids != null and ids.length != 0"> AND id IN <foreach collection="ids" item="v" in="json"> </foreach></if>
    </where>
`,
} as const;

/** <sql id> 片段原样导出（供 base repository 的结构化拼装等非语句消费）。 */
export const WebsiteSiteSqlFragments = {
    selectColumns: `id, display_name, description, enabled, auth_type, config_json, request_json, created_at_ms, updated_at_ms
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const WebsiteSiteSqlParams = {
    queryByParams: ["enabled"],
    insert: ["id", "displayName", "description", "enabled", "authType", "configJson", "requestJson", "createdAtMs", "updatedAtMs"],
    updateByParams: ["displayName", "description", "enabled", "authType", "configJson", "requestJson", "updatedAtMs", "id"],
    deleteByParams: ["id"],
} as const;
