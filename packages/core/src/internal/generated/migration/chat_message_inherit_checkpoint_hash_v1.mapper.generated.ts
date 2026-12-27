/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/chat-message-inherit-checkpoint-hash-v1.mapper.xml 生成，勿手改。
 * namespace=chat_message_inherit_checkpoint_hash_v1；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/migration
 */

export const ChatMessageInheritCheckpointHashV1Sql = {
    inheritFromPrevious: `UPDATE chat_message
   SET checkpoint_record_hash = (
         SELECT prev.checkpoint_record_hash
           FROM chat_message prev
          WHERE prev.session_id = chat_message.session_id
            AND prev.seq < chat_message.seq
            AND prev.checkpoint_record_hash IS NOT NULL
          ORDER BY prev.seq DESC
          LIMIT 1
       )
 WHERE checkpoint_record_hash IS NULL
   AND EXISTS (
         SELECT 1
           FROM chat_message prev
          WHERE prev.session_id = chat_message.session_id
            AND prev.seq < chat_message.seq
            AND prev.checkpoint_record_hash IS NOT NULL
       )
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const ChatMessageInheritCheckpointHashV1SqlParams = {
    inheritFromPrevious: [],
} as const;
