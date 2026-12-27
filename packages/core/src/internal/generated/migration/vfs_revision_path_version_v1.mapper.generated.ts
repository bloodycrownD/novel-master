/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/vfs-revision-path-version-v1.mapper.xml 生成，勿手改。
 * namespace=vfs_revision_path_version_v1；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/migration
 */

export const VfsRevisionPathVersionV1Sql = {
    copyRevisionRows: `INSERT INTO vfs_revision_new (version, path, status, mtime_ms, content_hash, source)
       SELECT version, path, status, mtime_ms, content_hash, source
         FROM vfs_revision
        ORDER BY version
`,
    copyEntryRows: `INSERT INTO vfs_entry_new (entry_id, path, parent_path, entry_kind, content_hash, head_version, mtime_ms, rule_json)
       SELECT entry_id, path, parent_path, entry_kind, content_hash,
              CASE WHEN head_version IS NULL OR CAST(head_version AS TEXT) = '0' THEN NULL ELSE head_version END,
              mtime_ms, rule_json
         FROM vfs_entry
        ORDER BY entry_id
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const VfsRevisionPathVersionV1SqlParams = {
    copyRevisionRows: [],
    copyEntryRows: [],
} as const;
