/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/chat-session.mapper.xml 生成，勿手改。
 * namespace=chat_session；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/sql/chat
 */

export const ChatSessionSql = {
    queryByParams: `SELECT id, project_id, title, parent_session_id, created_at_ms, updated_at_ms, deleted_at_ms, agent_id, model_id, run_state
    FROM chat_session
    <where>
      <if test="id != null"> AND id = #{id}</if>
      <if test="ids != null and ids.length != 0"> AND id IN <foreach collection="ids" item="v" in="json"> </foreach></if>
      <if test="projectId != null"> AND project_id = #{projectId}</if>
      <if test="projectIds != null and projectIds.length != 0"> AND project_id IN <foreach collection="projectIds" item="v" in="json"> </foreach></if>
      <if test="parentSessionId !== undefined"><choose><when test="parentSessionId == null"> AND parent_session_id IS NULL</when><otherwise> AND parent_session_id = #{parentSessionId}</otherwise></choose></if>
      <if test="deleted === false"> AND deleted_at_ms IS NULL</if>
      <if test="deleted === true"> AND deleted_at_ms IS NOT NULL</if>
      <if test="runStatuses != null and runStatuses.length != 0"> AND json_extract(run_state, '$.status') IN <foreach collection="runStatuses" item="v" in="json"> </foreach></if>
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
      <if test="deleted === false"> AND deleted_at_ms IS NULL</if>
      <if test="deleted === true"> AND deleted_at_ms IS NOT NULL</if>
      <if test="runStatuses != null and runStatuses.length != 0"> AND json_extract(run_state, '$.status') IN <foreach collection="runStatuses" item="v" in="json"> </foreach></if>
    </where>
`,
    insert: `INSERT INTO chat_session (id, project_id, title, parent_session_id, created_at_ms, updated_at_ms, deleted_at_ms, agent_id, model_id, run_state)
    VALUES (#{id}, #{projectId}, #{title}, #{parentSessionId}, #{createdAtMs}, #{updatedAtMs}, #{deletedAtMs}, #{agentId}, #{modelId}, #{runState})
`,
    updateById: `UPDATE chat_session
    <trim prefix="SET " suffixOverrides=",">
      <if test="title !== undefined">title = #{title},</if>
      <if test="agentId !== undefined">agent_id = #{agentId},</if>
      <if test="modelId !== undefined">model_id = #{modelId},</if>
      <if test="deletedAtMs !== undefined">deleted_at_ms = #{deletedAtMs},</if>
      <if test="updatedAtMs !== undefined">updated_at_ms = #{updatedAtMs},</if>
      <if test="runState !== undefined">run_state = #{runState},</if>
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
    listCopyingSessions: `SELECT id, project_id AS projectId
    FROM chat_session
    WHERE copy_status = 'copying'
`,
    listAgentConfigRows: `SELECT id, agent_config_json
    FROM chat_session
    WHERE agent_config_json IS NOT NULL AND agent_config_json != ''
`,
    listSessionRunStateRowsWithTokens: `SELECT session_id, run_id, status, started_at_ms, text_chars, thinking_chars, completion_tokens, token_source, updated_at_ms
    FROM session_run_state
    ORDER BY session_id
`,
    listSessionRunStateRowsWithoutTokens: `SELECT session_id, run_id, status, started_at_ms, text_chars, thinking_chars, updated_at_ms
    FROM session_run_state
    ORDER BY session_id
`,
    updateSessionRunStateById: `UPDATE chat_session
    SET run_state = #{runState}
    WHERE id = #{sessionId}
`,
} as const;

/** <sql id> 片段原样导出（供 base repository 的结构化拼装等非语句消费）。 */
export const ChatSessionSqlFragments = {
    selectColumns: `id, project_id, title, parent_session_id, created_at_ms, updated_at_ms, deleted_at_ms, agent_id, model_id, run_state
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const ChatSessionSqlParams = {
    queryByParams: ["id", "projectId", "parentSessionId"],
    count: ["id", "projectId", "parentSessionId"],
    insert: ["id", "projectId", "title", "parentSessionId", "createdAtMs", "updatedAtMs", "deletedAtMs", "agentId", "modelId", "runState"],
    updateById: ["title", "agentId", "modelId", "deletedAtMs", "updatedAtMs", "runState", "id"],
    deleteById: ["id"],
    deleteByProject: ["projectId"],
    listCopyingSessions: [],
    listAgentConfigRows: [],
    listSessionRunStateRowsWithTokens: [],
    listSessionRunStateRowsWithoutTokens: [],
    updateSessionRunStateById: ["runState", "sessionId"],
} as const;
