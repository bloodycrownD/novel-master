/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/session-run-state-legacy.mapper.xml 生成，勿手改。
 * namespace=session_run_state_legacy；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/migration
 */

export const SessionRunStateLegacySql = {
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

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const SessionRunStateLegacySqlParams = {
    listSessionRunStateRowsWithTokens: [],
    listSessionRunStateRowsWithoutTokens: [],
    updateSessionRunStateById: ["runState", "sessionId"],
} as const;
