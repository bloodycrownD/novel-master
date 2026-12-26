/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/message-checkpoint.mapper.xml 生成，勿手改。
 * namespace=message_checkpoint；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/sql/message
 */

export const MessageCheckpointSql = {
    queryByParams: `SELECT session_id, message_id, created_at_ms, record_hash
    FROM message_checkpoint
    <where>
      <if test="sessionId != null"> AND session_id = #{sessionId}</if>
      <if test="messageIds != null and messageIds.length != 0"> AND message_id IN (<foreach collection="messageIds" item="id" separator=", ">#{id}</foreach>)</if>
    </where>
    ORDER BY session_id ASC, message_id ASC
`,
    insertDeleteAnchor: `DELETE FROM message_checkpoint
       WHERE session_id = #{sessionId} AND message_id = #{messageId}
`,
    insertAnchor: `INSERT INTO message_checkpoint (session_id, message_id, created_at_ms, record_hash)
       VALUES (#{sessionId}, #{messageId}, #{createdAtMs}, #{recordHash})
`,
    insertBatchAnchors: `INSERT INTO message_checkpoint (session_id, message_id, created_at_ms, record_hash) VALUES <foreach collection="rows" item="row" separator=",">(?, ?, ?, ?)</foreach>
`,
    listCopySources: `SELECT DISTINCT r.record_hash, r.payload
  FROM message_checkpoint c
  JOIN temp.tmp_message_copy_map m ON m.old_id = c.message_id
  JOIN checkpoint_record r ON r.record_hash = c.record_hash
 WHERE c.session_id = #{fromSessionId}
`,
    insertCopyHashes: `INSERT INTO temp.tmp_checkpoint_copy_hash (old_hash, new_hash) VALUES <foreach collection="rows" item="row" separator=", ">(?, ?)</foreach>
`,
    copyBySession: `INSERT INTO message_checkpoint (session_id, message_id, created_at_ms, record_hash)
SELECT #{toSessionId}, m.new_id, c.created_at_ms, h.new_hash
  FROM message_checkpoint c
  JOIN temp.tmp_message_copy_map m ON m.old_id = c.message_id
  JOIN temp.tmp_checkpoint_copy_hash h ON h.old_hash = c.record_hash
 WHERE c.session_id = #{fromSessionId}
`,
    insertRecordIgnore: `INSERT OR IGNORE INTO checkpoint_record (record_hash, payload)
       VALUES (#{recordHash}, #{payload})
`,
    queryRecordsByParams: `SELECT record_hash, payload
    FROM checkpoint_record
    WHERE record_hash IN (<foreach collection="recordHashes" item="h" separator=", ">#{h}</foreach>)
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
    deleteByParams: `DELETE
    FROM message_checkpoint
    <where>
      <if test="sessionId != null"> AND session_id = #{sessionId}</if>
      <if test="messageIds != null and messageIds.length != 0"> AND message_id IN (<foreach collection="messageIds" item="id" separator=", ">#{id}</foreach>)</if>
    </where>
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const MessageCheckpointSqlParams = {
    queryByParams: ["sessionId", "id"],
    insertDeleteAnchor: ["sessionId", "messageId"],
    insertAnchor: ["sessionId", "messageId", "createdAtMs", "recordHash"],
    insertBatchAnchors: [],
    listCopySources: ["fromSessionId"],
    insertCopyHashes: [],
    copyBySession: ["toSessionId", "fromSessionId"],
    insertRecordIgnore: ["recordHash", "payload"],
    queryRecordsByParams: ["h"],
    listAliveRecordHashes: [],
    deleteRecordsNotReferenced: [],
    findCheckpointMessageIdAtOrBefore: ["sessionId", "maxSeq"],
    deleteByParams: ["sessionId", "id"],
} as const;
