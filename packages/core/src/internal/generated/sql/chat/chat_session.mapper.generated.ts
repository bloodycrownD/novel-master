/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/chat-session.mapper.xml 生成，勿手改。
 * namespace=chat_session；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/sql/chat
 */

export const ChatSessionSql = {
    listByProject: `SELECT id, project_id, title, parent_session_id, created_at_ms, updated_at_ms, deleted_at_ms, copy_status, copy_source_session_id, copy_source_seq, agent_config_json
    FROM chat_session
    WHERE project_id = #{projectId} AND parent_session_id IS NULL AND deleted_at_ms IS NULL
    ORDER BY created_at_ms
`,
    listByParentSession: `SELECT id, project_id, title, parent_session_id, created_at_ms, updated_at_ms, deleted_at_ms, copy_status, copy_source_session_id, copy_source_seq, agent_config_json
    FROM chat_session
    WHERE parent_session_id = #{parentSessionId} AND deleted_at_ms IS NULL
    ORDER BY created_at_ms
`,
    listAllByProject: `SELECT id, project_id, title, parent_session_id, created_at_ms, updated_at_ms, deleted_at_ms, copy_status, copy_source_session_id, copy_source_seq, agent_config_json
    FROM chat_session
    WHERE project_id IN (<foreach collection="projectIds" item="projectId" separator=", ">#{projectId}</foreach>)
    ORDER BY created_at_ms
`,
    listAllByParentSession: `SELECT id, project_id, title, parent_session_id, created_at_ms, updated_at_ms, deleted_at_ms, copy_status, copy_source_session_id, copy_source_seq, agent_config_json
    FROM chat_session
    WHERE parent_session_id = #{parentSessionId}
    ORDER BY created_at_ms
`,
    listDeleted: `SELECT id, project_id, title, parent_session_id, created_at_ms, updated_at_ms, deleted_at_ms, copy_status, copy_source_session_id, copy_source_seq, agent_config_json
    FROM chat_session
    WHERE deleted_at_ms IS NOT NULL
    ORDER BY created_at_ms
`,
    listAlive: `SELECT id, project_id
    FROM chat_session
    WHERE deleted_at_ms IS NULL
    ORDER BY created_at_ms
`,
    countAlive: `SELECT COUNT(*) AS cnt
    FROM chat_session
    WHERE deleted_at_ms IS NULL AND id IN (<foreach collection="ids" item="id" separator=", ">#{id}</foreach>)
`,
    findAliveById: `SELECT id, project_id, title, parent_session_id, created_at_ms, updated_at_ms, deleted_at_ms, copy_status, copy_source_session_id, copy_source_seq, agent_config_json
    FROM chat_session
    WHERE id = #{id} AND deleted_at_ms IS NULL
`,
    isDeleted: `SELECT 1 AS deleted FROM chat_session WHERE id = #{id} AND deleted_at_ms IS NOT NULL
`,
    markDeleted: `UPDATE chat_session
    SET deleted_at_ms = #{deletedAtMs}
    WHERE deleted_at_ms IS NULL AND id IN (<foreach collection="ids" item="id" separator=", ">#{id}</foreach>)
`,
    listByCopyStatus: `SELECT id, project_id, title, parent_session_id, created_at_ms, updated_at_ms, deleted_at_ms, copy_status, copy_source_session_id, copy_source_seq, agent_config_json
    FROM chat_session
    WHERE copy_status = #{status}
    ORDER BY created_at_ms
`,
    setCopyStatus: `UPDATE chat_session SET copy_status = #{status} WHERE id = #{id}
`,
    clearCopyState: `UPDATE chat_session SET copy_status = NULL, copy_source_session_id = NULL, copy_source_seq = NULL WHERE id = #{id}
`,
    updateTitle: `UPDATE chat_session SET title = #{title}, updated_at_ms = #{updatedAtMs} WHERE id = #{id}
`,
    deleteByProject: `DELETE FROM chat_session WHERE project_id = #{projectId}
`,
    getComposerDraftJson: `SELECT composer_draft_json FROM chat_session WHERE id = #{id}
`,
    setComposerDraftJson: `UPDATE chat_session SET composer_draft_json = #{draftJson} WHERE id = #{id}
`,
    getSessionAgentConfig: `SELECT agent_config_json FROM chat_session WHERE id = #{id}
`,
    setSessionAgentConfig: `UPDATE chat_session SET agent_config_json = #{agentConfigJson}, updated_at_ms = #{updatedAtMs} WHERE id = #{id}
`,
    touchUpdatedAt: `UPDATE chat_session SET updated_at_ms = #{updatedAtMs} WHERE id = #{id}
`,
    insert: `INSERT INTO chat_session (id, project_id, title, parent_session_id, created_at_ms, updated_at_ms, deleted_at_ms, copy_status, copy_source_session_id, copy_source_seq, agent_config_json)
    VALUES (#{id}, #{projectId}, #{title}, #{parentSessionId}, #{createdAtMs}, #{updatedAtMs}, #{deletedAtMs}, #{copyStatus}, #{copySourceSessionId}, #{copySourceSeq}, #{agentConfigJson})
`,
    findById: `SELECT id, project_id, title, parent_session_id, created_at_ms, updated_at_ms, deleted_at_ms, copy_status, copy_source_session_id, copy_source_seq, agent_config_json
    FROM chat_session
    WHERE id = #{id}
`,
    delete: `DELETE
    FROM chat_session
    WHERE id = #{id}
`,
    listAgentConfigs: `SELECT id, agent_config_json
    FROM chat_session
    WHERE deleted_at_ms IS NULL
`,
} as const;

/** <sql id> 片段原样导出（供 base repository 的结构化拼装等非语句消费）。 */
export const ChatSessionSqlFragments = {
    selectColumns: `id, project_id, title, parent_session_id, created_at_ms, updated_at_ms, deleted_at_ms, copy_status, copy_source_session_id, copy_source_seq, agent_config_json
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const ChatSessionSqlParams = {
    listByProject: ["projectId"],
    listByParentSession: ["parentSessionId"],
    listAllByProject: ["projectId"],
    listAllByParentSession: ["parentSessionId"],
    listDeleted: [],
    listAlive: [],
    countAlive: ["id"],
    findAliveById: ["id"],
    isDeleted: ["id"],
    markDeleted: ["deletedAtMs", "id"],
    listByCopyStatus: ["status"],
    setCopyStatus: ["status", "id"],
    clearCopyState: ["id"],
    updateTitle: ["title", "updatedAtMs", "id"],
    deleteByProject: ["projectId"],
    getComposerDraftJson: ["id"],
    setComposerDraftJson: ["draftJson", "id"],
    getSessionAgentConfig: ["id"],
    setSessionAgentConfig: ["agentConfigJson", "updatedAtMs", "id"],
    touchUpdatedAt: ["updatedAtMs", "id"],
    insert: ["id", "projectId", "title", "parentSessionId", "createdAtMs", "updatedAtMs", "deletedAtMs", "copyStatus", "copySourceSessionId", "copySourceSeq", "agentConfigJson"],
    findById: ["id"],
    delete: ["id"],
    listAgentConfigs: [],
} as const;
