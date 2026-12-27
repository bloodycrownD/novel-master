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
    listAliveRecordHashes: `SELECT DISTINCT m.checkpoint_record_hash AS record_hash,
       m.session_id AS session_id,
       s.project_id AS project_id,
       r.payload AS payload
    FROM chat_message m
    JOIN chat_session s ON s.id = m.session_id
    JOIN checkpoint_record r ON r.record_hash = m.checkpoint_record_hash
    WHERE m.checkpoint_record_hash IS NOT NULL
`,
    deleteRecordsNotReferenced: `DELETE FROM checkpoint_record
       WHERE record_hash NOT IN (SELECT DISTINCT checkpoint_record_hash FROM chat_message WHERE checkpoint_record_hash IS NOT NULL)
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const CheckpointRecordSqlParams = {
    insertRecordIgnore: ["recordHash", "payload"],
    queryRecordsByParams: ["h"],
    listAliveRecordHashes: [],
    deleteRecordsNotReferenced: [],
} as const;
