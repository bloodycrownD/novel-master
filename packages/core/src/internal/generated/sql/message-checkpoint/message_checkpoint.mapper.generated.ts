/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/message-checkpoint.mapper.xml 生成，勿手改。
 * namespace=message_checkpoint；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/sql/message-checkpoint
 */

export const MessageCheckpointSql = {
    hasCheckpoint: `SELECT 1 AS one FROM message_checkpoint
       WHERE session_id = #{sessionId} AND message_id = #{messageId}
       LIMIT 1
`,
    hasAnyCheckpointForSession: `SELECT 1 AS one FROM message_checkpoint
       WHERE session_id = #{sessionId}
       LIMIT 1
`,
    countCheckpointsForMessages: `SELECT COUNT(*) AS n
    FROM message_checkpoint
    WHERE session_id = #{sessionId} AND message_id IN (<foreach collection="ids" item="id" separator=", ">#{id}</foreach>)
`,
    insertCheckpointDeleteCheckpoint: `DELETE FROM message_checkpoint
       WHERE session_id = #{sessionId} AND message_id = #{messageId}
`,
    insertCheckpointInsertCheckpoint: `INSERT INTO message_checkpoint (session_id, message_id, created_at_ms, record_hash)
       VALUES (#{sessionId}, #{messageId}, #{createdAtMs}, #{recordHash})
`,
    seedCheckpointsInsertCheckpoints: `INSERT INTO message_checkpoint (session_id, message_id, created_at_ms, record_hash) VALUES <foreach collection="rows" item="row" separator=",">(?, ?, ?, ?)</foreach>
`,
    findRecordHashesByMessageIds: `SELECT message_id, record_hash
    FROM message_checkpoint
    WHERE session_id = #{sessionId} AND message_id IN (<foreach collection="ids" item="id" separator=", ">#{id}</foreach>)
`,
    insertRecordIgnore: `INSERT OR IGNORE INTO checkpoint_record (record_hash, payload)
       VALUES (#{recordHash}, #{payload})
`,
    findPayloadByHash: `SELECT payload FROM checkpoint_record
       WHERE record_hash = #{recordHash}
`,
    findPayloadsByHashes: `SELECT record_hash, payload
    FROM checkpoint_record
    WHERE record_hash IN (<foreach collection="hashes" item="h" separator=", ">#{h}</foreach>)
`,
    listAliveRecordHashes: `SELECT DISTINCT record_hash FROM message_checkpoint
`,
    deleteRecordsNotReferenced: `DELETE FROM checkpoint_record
       WHERE record_hash NOT IN (SELECT DISTINCT record_hash FROM message_checkpoint)
`,
    findCheckpointMessageIdAtOrBefore: `SELECT mc.message_id
       FROM message_checkpoint mc
       JOIN chat_message cm
         ON cm.id = mc.message_id AND cm.session_id = mc.session_id
       WHERE mc.session_id = #{sessionId} AND cm.seq <= #{maxSeq}
       ORDER BY cm.seq DESC
       LIMIT 1
`,
    findLastCheckpointedMessageId: `SELECT mc.message_id
       FROM message_checkpoint mc
       JOIN chat_message cm
         ON cm.id = mc.message_id AND cm.session_id = mc.session_id
       WHERE mc.session_id = #{sessionId}
       ORDER BY cm.seq DESC
       LIMIT 1
`,
    deleteCheckpointsForMessagesDeleteCheckpoints: `DELETE
    FROM message_checkpoint
    WHERE session_id = #{sessionId} AND message_id IN (<foreach collection="ids" item="id" separator=", ">#{id}</foreach>)
`,
    deleteCheckpointsForSessionDeleteCheckpoints: `DELETE
    FROM message_checkpoint
    WHERE session_id = #{sessionId}
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const MessageCheckpointSqlParams = {
    hasCheckpoint: ["sessionId", "messageId"],
    hasAnyCheckpointForSession: ["sessionId"],
    countCheckpointsForMessages: ["sessionId", "id"],
    insertCheckpointDeleteCheckpoint: ["sessionId", "messageId"],
    insertCheckpointInsertCheckpoint: ["sessionId", "messageId", "createdAtMs", "recordHash"],
    seedCheckpointsInsertCheckpoints: [],
    findRecordHashesByMessageIds: ["sessionId", "id"],
    insertRecordIgnore: ["recordHash", "payload"],
    findPayloadByHash: ["recordHash"],
    findPayloadsByHashes: ["h"],
    listAliveRecordHashes: [],
    deleteRecordsNotReferenced: [],
    findCheckpointMessageIdAtOrBefore: ["sessionId", "maxSeq"],
    findLastCheckpointedMessageId: ["sessionId"],
    deleteCheckpointsForMessagesDeleteCheckpoints: ["sessionId", "id"],
    deleteCheckpointsForSessionDeleteCheckpoints: ["sessionId"],
} as const;
