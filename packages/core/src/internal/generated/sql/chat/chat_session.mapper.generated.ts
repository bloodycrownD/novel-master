/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/chat-session.mapper.xml 生成，勿手改。
 * namespace=chat_session；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/sql/chat
 */

export const ChatSessionSql = {
    queryByParams: `SELECT id, project_id, title, parent_session_id, created_at_ms, updated_at_ms, deleted_at_ms, copy_status, copy_source_session_id, copy_source_seq, agent_config_json, composer_draft_json
    FROM chat_session
    <where>
      <if test="id != null"> AND id = #{id}</if>
      <if test="ids != null and ids.length != 0"> AND id IN <foreach collection="ids" item="v" in="json"> </foreach></if>
      <if test="projectId != null"> AND project_id = #{projectId}</if>
      <if test="projectIds != null and projectIds.length != 0"> AND project_id IN <foreach collection="projectIds" item="v" in="json"> </foreach></if>
      <if test="parentSessionId !== undefined"><choose><when test="parentSessionId == null"> AND parent_session_id IS NULL</when><otherwise> AND parent_session_id = #{parentSessionId}</otherwise></choose></if>
      <if test="copyStatus != null"> AND copy_status = #{copyStatus}</if>
      <if test="deleted === false"> AND deleted_at_ms IS NULL</if>
      <if test="deleted === true"> AND deleted_at_ms IS NOT NULL</if>
    </where>
    ORDER BY created_at_ms
`,
    count: `SELECT COUNT(*) AS cnt
    FROM chat_session
    <where>
      <if test="id != null"> AND id = #{id}</if>
      <if test="ids != null and ids.length != 0"> AND id IN <foreach collection="ids" item="v" in="json"> </foreach></if>
      <if test="projectId != null"> AND project_id = #{projectId}</if>
      <if test="projectIds != null and projectIds.length != 0"> AND project_id IN <foreach collection="projectIds" item="v" in="json"> </foreach></if>
      <if test="parentSessionId !== undefined"><choose><when test="parentSessionId == null"> AND parent_session_id IS NULL</when><otherwise> AND parent_session_id = #{parentSessionId}</otherwise></choose></if>
      <if test="copyStatus != null"> AND copy_status = #{copyStatus}</if>
      <if test="deleted === false"> AND deleted_at_ms IS NULL</if>
      <if test="deleted === true"> AND deleted_at_ms IS NOT NULL</if>
    </where>
`,
    insert: `INSERT INTO chat_session (id, project_id, title, parent_session_id, created_at_ms, updated_at_ms, deleted_at_ms, copy_status, copy_source_session_id, copy_source_seq, agent_config_json, composer_draft_json)
    VALUES (#{id}, #{projectId}, #{title}, #{parentSessionId}, #{createdAtMs}, #{updatedAtMs}, #{deletedAtMs}, #{copyStatus}, #{copySourceSessionId}, #{copySourceSeq}, #{agentConfigJson}, #{composerDraftJson})
`,
    updateById: `UPDATE chat_session
    <trim prefix="SET " suffixOverrides=",">
      <if test="title !== undefined">title = #{title},</if>
      <if test="agentConfigJson !== undefined">agent_config_json = #{agentConfigJson},</if>
      <if test="composerDraftJson !== undefined">composer_draft_json = #{composerDraftJson},</if>
      <if test="copyStatus !== undefined"><choose><when test="copyStatus == null">copy_status = NULL, copy_source_session_id = NULL, copy_source_seq = NULL,</when><otherwise>copy_status = #{copyStatus},</otherwise></choose></if>
      <if test="deletedAtMs !== undefined">deleted_at_ms = #{deletedAtMs},</if>
      <if test="updatedAtMs !== undefined">updated_at_ms = #{updatedAtMs},</if>
    </trim>
    <where>
      <if test="id != null"> AND id = #{id}</if>
      <if test="ids != null and ids.length != 0"> AND id IN <foreach collection="ids" item="v" in="json"> </foreach></if>
      <if test="deleted === false"> AND deleted_at_ms IS NULL</if>
      <if test="deleted === true"> AND deleted_at_ms IS NOT NULL</if>
    </where>
`,
    deleteById: `DELETE FROM chat_session WHERE id = #{id}
`,
    deleteByProject: `DELETE FROM chat_session WHERE project_id = #{projectId}
`,
} as const;

/** <sql id> 片段原样导出（供 base repository 的结构化拼装等非语句消费）。 */
export const ChatSessionSqlFragments = {
    selectColumns: `id, project_id, title, parent_session_id, created_at_ms, updated_at_ms, deleted_at_ms, copy_status, copy_source_session_id, copy_source_seq, agent_config_json, composer_draft_json
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const ChatSessionSqlParams = {
    queryByParams: ["id", "projectId", "parentSessionId", "copyStatus"],
    count: ["id", "projectId", "parentSessionId", "copyStatus"],
    insert: ["id", "projectId", "title", "parentSessionId", "createdAtMs", "updatedAtMs", "deletedAtMs", "copyStatus", "copySourceSessionId", "copySourceSeq", "agentConfigJson", "composerDraftJson"],
    updateById: ["title", "agentConfigJson", "composerDraftJson", "copyStatus", "deletedAtMs", "updatedAtMs", "id"],
    deleteById: ["id"],
    deleteByProject: ["projectId"],
} as const;
