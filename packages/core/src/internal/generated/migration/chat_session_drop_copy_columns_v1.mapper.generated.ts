/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/chat-session-drop-copy-columns-v1.mapper.xml 生成，勿手改。
 * namespace=chat_session_drop_copy_columns_v1；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/migration
 */

export const ChatSessionDropCopyColumnsV1Sql = {
    deleteCheckpointRecordsNotReferenced: `DELETE FROM checkpoint_record WHERE record_hash NOT IN (SELECT DISTINCT checkpoint_record_hash FROM chat_message WHERE checkpoint_record_hash IS NOT NULL)
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const ChatSessionDropCopyColumnsV1SqlParams = {
    deleteCheckpointRecordsNotReferenced: [],
} as const;
