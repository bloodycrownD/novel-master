/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/checkpoint-record.mapper.xml 生成，勿手改。
 * namespace=checkpoint_record；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/sql/message
 */

export const CheckpointRecordSql = {
    insertRecordIgnore: `INSERT OR IGNORE INTO checkpoint_record (record_hash, payload)
       VALUES (#{recordHash}, #{payload})
`,
    queryRecordsByParams: `SELECT record_hash, payload
    FROM checkpoint_record
    WHERE record_hash IN (<foreach collection="recordHashes" item="h" separator=", ">#{h}</foreach>)
`,
    listAliveRecordHashes: `SELECT DISTINCT checkpoint_record_hash AS record_hash
    FROM chat_message
    WHERE checkpoint_record_hash IS NOT NULL
`,
    deleteRecordsNotReferenced: `DELETE FROM checkpoint_record
       WHERE record_hash NOT IN (SELECT DISTINCT checkpoint_record_hash FROM chat_message WHERE checkpoint_record_hash IS NOT NULL)
`,
    listCopySources: `SELECT DISTINCT r.record_hash, r.payload
  FROM chat_message c
  JOIN temp.tmp_message_copy_map m ON m.old_id = c.id
  JOIN checkpoint_record r ON r.record_hash = c.checkpoint_record_hash
 WHERE c.session_id = #{fromSessionId}
`,
    insertCopyHashes: `INSERT INTO temp.tmp_checkpoint_copy_hash (old_hash, new_hash) VALUES <foreach collection="rows" item="row" separator=", ">(?, ?)</foreach>
`,
    copyBySession: `UPDATE chat_message AS target
   SET checkpoint_record_hash = h.new_hash
  FROM temp.tmp_message_copy_map m
  JOIN chat_message AS source ON source.id = m.old_id
  JOIN temp.tmp_checkpoint_copy_hash h ON h.old_hash = source.checkpoint_record_hash
 WHERE target.id = m.new_id
   AND target.session_id = #{toSessionId}
   AND source.session_id = #{fromSessionId}
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const CheckpointRecordSqlParams = {
    insertRecordIgnore: ["recordHash", "payload"],
    queryRecordsByParams: ["h"],
    listAliveRecordHashes: [],
    deleteRecordsNotReferenced: [],
    listCopySources: ["fromSessionId"],
    insertCopyHashes: [],
    copyBySession: ["toSessionId", "fromSessionId"],
} as const;
