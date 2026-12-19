/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/chat-project.mapper.xml 生成，勿手改。
 * namespace=chat_project；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/sql/chat
 */

export const ChatProjectSql = {
    queryByParams: `SELECT id, name, created_at_ms, updated_at_ms, deleted_at_ms, agent_config_json
    FROM chat_project
    <where>
      <if test="id != null"> AND id = #{id}</if>
      <if test="ids != null and ids.length != 0"> AND id IN <foreach collection="ids" item="v" in="json"> </foreach></if>
      <if test="deleted === false"> AND deleted_at_ms IS NULL</if>
      <if test="deleted === true"> AND deleted_at_ms IS NOT NULL</if>
    </where>
    ORDER BY created_at_ms
`,
    count: `SELECT COUNT(*) AS cnt
    FROM chat_project
    <where>
      <if test="id != null"> AND id = #{id}</if>
      <if test="ids != null and ids.length != 0"> AND id IN <foreach collection="ids" item="v" in="json"> </foreach></if>
      <if test="deleted === false"> AND deleted_at_ms IS NULL</if>
      <if test="deleted === true"> AND deleted_at_ms IS NOT NULL</if>
    </where>
`,
    insert: `INSERT INTO chat_project (id, name, created_at_ms, updated_at_ms, deleted_at_ms, agent_config_json)
    VALUES (#{id}, #{name}, #{createdAtMs}, #{updatedAtMs}, #{deletedAtMs}, #{agentConfigJson})
`,
    updateById: `UPDATE chat_project
    <trim prefix="SET " suffixOverrides=",">
      <if test="name !== undefined">name = #{name},</if>
      <if test="agentConfigJson !== undefined">agent_config_json = #{agentConfigJson},</if>
      <if test="updatedAtMs !== undefined">updated_at_ms = #{updatedAtMs},</if>
      <if test="deletedAtMs !== undefined">deleted_at_ms = #{deletedAtMs},</if>
    </trim>
    <where>
      <if test="id != null"> AND id = #{id}</if>
      <if test="ids != null and ids.length != 0"> AND id IN <foreach collection="ids" item="v" in="json"> </foreach></if>
      <if test="deleted === false"> AND deleted_at_ms IS NULL</if>
      <if test="deleted === true"> AND deleted_at_ms IS NOT NULL</if>
    </where>
`,
    deleteById: `DELETE FROM chat_project WHERE id = #{id}
`,
} as const;

/** <sql id> 片段原样导出（供 base repository 的结构化拼装等非语句消费）。 */
export const ChatProjectSqlFragments = {
    selectColumns: `id, name, created_at_ms, updated_at_ms, deleted_at_ms, agent_config_json
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const ChatProjectSqlParams = {
    queryByParams: ["id"],
    count: ["id"],
    insert: ["id", "name", "createdAtMs", "updatedAtMs", "deletedAtMs", "agentConfigJson"],
    updateById: ["name", "agentConfigJson", "updatedAtMs", "deletedAtMs", "id"],
    deleteById: ["id"],
} as const;
