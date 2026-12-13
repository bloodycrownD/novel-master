/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/db-maintenance.mapper.xml 生成，勿手改。
 * namespace=db_maintenance；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/sql/db-maintenance
 */

export const DbMaintenanceSql = {
    softDeletedMessageBytes: `SELECT COALESCE(SUM(LENGTH(m.content_json) + COALESCE(LENGTH(m.raw_json), 0)), 0) AS n
       FROM chat_message m
       WHERE m.session_id IN (
         SELECT s.id FROM chat_session s JOIN chat_project p ON s.project_id = p.id
         WHERE p.deleted_at_ms IS NOT NULL
       )
`,
    softDeletedBlobBytes: `SELECT COALESCE(SUM(b.byte_len), 0) AS n
       FROM vfs_content_blob b
       WHERE EXISTS (
         SELECT 1 FROM vfs_entry e WHERE e.content_hash = b.content_hash
         UNION
         SELECT 1 FROM vfs_revision r WHERE r.content_hash = b.content_hash
       )
       AND NOT EXISTS (
         SELECT 1 FROM vfs_entry e
         WHERE e.content_hash = b.content_hash
           AND NOT EXISTS (
             SELECT 1 FROM chat_project p WHERE p.deleted_at_ms IS NOT NULL
             AND (e.path = '/projects/' || p.id OR e.path LIKE '/projects/' || p.id || '/%')
           )
       )
       AND NOT EXISTS (
         SELECT 1 FROM vfs_revision r
         WHERE r.content_hash = b.content_hash
           AND NOT EXISTS (
             SELECT 1 FROM chat_project p WHERE p.deleted_at_ms IS NOT NULL
             AND (r.path = '/projects/' || p.id OR r.path LIKE '/projects/' || p.id || '/%')
           )
       )
`,
    softDeletedFileCacheBytes: `SELECT COALESCE(SUM(b.byte_len), 0) AS n
       FROM session_file_cache_blob b
       WHERE EXISTS (
         SELECT 1 FROM session_file_cache_entry e
         JOIN chat_session s ON s.id = e.session_id
         JOIN chat_project p ON p.id = s.project_id
         WHERE p.deleted_at_ms IS NOT NULL AND e.content_hash = b.content_hash
       )
       AND NOT EXISTS (
         SELECT 1 FROM session_file_cache_entry e
         JOIN chat_session s ON s.id = e.session_id
         JOIN chat_project p ON p.id = s.project_id
         WHERE p.deleted_at_ms IS NULL AND e.content_hash = b.content_hash
       )
`,
    softDeletedKkvBytes: `SELECT COALESCE(SUM(LENGTH(k.value)), 0) AS n
       FROM session_kkv_entry k
       JOIN chat_session s ON s.id = k.session_id
       JOIN chat_project p ON p.id = s.project_id
       WHERE p.deleted_at_ms IS NOT NULL
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const DbMaintenanceSqlParams = {
    softDeletedMessageBytes: [],
    softDeletedBlobBytes: [],
    softDeletedFileCacheBytes: [],
    softDeletedKkvBytes: [],
} as const;
