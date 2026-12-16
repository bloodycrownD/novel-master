/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/chat-project.mapper.xml 生成，勿手改。
 * namespace=chat_project；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/sql/chat
 */

export const ChatProjectSql = {
    list: `SELECT id, name, created_at_ms, updated_at_ms FROM chat_project WHERE deleted_at_ms IS NULL ORDER BY created_at_ms
`,
    listDeleted: `SELECT id, name, created_at_ms, updated_at_ms FROM chat_project WHERE deleted_at_ms IS NOT NULL ORDER BY created_at_ms
`,
    countAlive: `SELECT COUNT(*) AS cnt
    FROM chat_project
    WHERE deleted_at_ms IS NULL AND id IN (<foreach collection="ids" item="id" separator=", ">#{id}</foreach>)
`,
    isDeleted: `SELECT 1 AS deleted FROM chat_project WHERE id = #{id} AND deleted_at_ms IS NOT NULL
`,
    markDeleted: `UPDATE chat_project
    SET deleted_at_ms = #{deletedAtMs}
    WHERE deleted_at_ms IS NULL AND id IN (<foreach collection="ids" item="id" separator=", ">#{id}</foreach>)
`,
    updateName: `UPDATE chat_project SET name = #{name}, updated_at_ms = #{updatedAtMs} WHERE id = #{id}
`,
    getAgentConfig: `SELECT agent_config_json FROM chat_project WHERE id = #{id}
`,
    updateAgentConfig: `UPDATE chat_project
    SET agent_config_json = #{configJson}, updated_at_ms = #{updatedAtMs}
    WHERE id = #{id}
`,
    touchUpdatedAt: `UPDATE chat_project SET updated_at_ms = #{updatedAtMs} WHERE id = #{id}
`,
    insert: `INSERT INTO chat_project (id, name, created_at_ms, updated_at_ms)
    VALUES (#{id}, #{name}, #{createdAtMs}, #{updatedAtMs})
`,
    insertWithAgentConfig: `INSERT INTO chat_project (id, name, created_at_ms, updated_at_ms, agent_config_json)
    VALUES (#{id}, #{name}, #{createdAtMs}, #{updatedAtMs}, #{agentConfigJson})
`,
    findById: `SELECT id, name, created_at_ms, updated_at_ms
    FROM chat_project
    WHERE id = #{id}
`,
    delete: `DELETE
    FROM chat_project
    WHERE id = #{id}
`,
    listAgentConfigs: `SELECT id, agent_config_json
    FROM chat_project
    WHERE deleted_at_ms IS NULL
`,
} as const;

/** <sql id> 片段原样导出（供 base repository 的结构化拼装等非语句消费）。 */
export const ChatProjectSqlFragments = {
    selectColumns: `id, name, created_at_ms, updated_at_ms
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const ChatProjectSqlParams = {
    list: [],
    listDeleted: [],
    countAlive: ["id"],
    isDeleted: ["id"],
    markDeleted: ["deletedAtMs", "id"],
    updateName: ["name", "updatedAtMs", "id"],
    getAgentConfig: ["id"],
    updateAgentConfig: ["configJson", "updatedAtMs", "id"],
    touchUpdatedAt: ["updatedAtMs", "id"],
    insert: ["id", "name", "createdAtMs", "updatedAtMs"],
    insertWithAgentConfig: ["id", "name", "createdAtMs", "updatedAtMs", "agentConfigJson"],
    findById: ["id"],
    delete: ["id"],
    listAgentConfigs: [],
} as const;
