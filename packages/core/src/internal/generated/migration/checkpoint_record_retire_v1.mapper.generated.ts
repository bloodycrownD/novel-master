/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/checkpoint-record-retire-v1.mapper.xml 生成，勿手改。
 * namespace=checkpoint_record_retire_v1；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/migration
 */

export const CheckpointRecordRetireV1Sql = {
    padRevisionNumeric: `UPDATE vfs_revision SET version = printf('%020d', version) WHERE typeof(version) IN ('integer', 'real')
`,
    padRevisionDigitText: `UPDATE vfs_revision SET version = printf('%020d', CAST(version AS INTEGER))
 WHERE typeof(version) = 'text' AND length(version) < 20 AND length(version) > 0 AND version NOT GLOB '*[^0-9]*'
`,
    padEntryNumeric: `UPDATE vfs_entry SET head_version = printf('%020d', head_version) WHERE typeof(head_version) IN ('integer', 'real')
`,
    padEntryDigitText: `UPDATE vfs_entry SET head_version = printf('%020d', CAST(head_version AS INTEGER))
 WHERE typeof(head_version) = 'text' AND length(head_version) < 20 AND length(head_version) > 0 AND head_version NOT GLOB '*[^0-9]*'
`,
    listCheckpointRecords: `SELECT record_hash AS recordHash, payload FROM checkpoint_record
`,
    updateSnapshotVersionByHash: `UPDATE chat_message SET snapshot_version = #{cut} WHERE checkpoint_record_hash = #{recordHash}
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const CheckpointRecordRetireV1SqlParams = {
    padRevisionNumeric: [],
    padRevisionDigitText: [],
    padEntryNumeric: [],
    padEntryDigitText: [],
    listCheckpointRecords: [],
    updateSnapshotVersionByHash: ["cut", "recordHash"],
} as const;
