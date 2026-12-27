/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/checkpoint-record-snapshot-version-v1.mapper.xml 生成，勿手改。
 * namespace=checkpoint_record_snapshot_version_v1；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/migration
 */

export const CheckpointRecordSnapshotVersionV1Sql = {
    columns: `PRAGMA table_info(checkpoint_record)
`,
    addSnapshotVersion: `ALTER TABLE checkpoint_record ADD COLUMN snapshot_version TEXT NOT NULL DEFAULT ''
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const CheckpointRecordSnapshotVersionV1SqlParams = {
    columns: [],
    addSnapshotVersion: [],
} as const;
