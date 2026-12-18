/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/vfs-revision.mapper.xml 生成，勿手改。
 * namespace=vfs_revision；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/sql/vfs
 */

export const VfsRevisionSql = {
    selectMaxVersion: `SELECT MAX(version) AS max_version FROM vfs_revision
`,
    append: `INSERT INTO vfs_revision (version, path, content_hash, status, mtime_ms, source)
       VALUES (#{version}, #{path}, #{contentHash}, #{status}, #{mtimeMs}, #{source})
`,
    appendMany: `INSERT INTO vfs_revision (version, path, content_hash, status, mtime_ms, source) VALUES <foreach collection="rows" item="row" separator=",">(?, ?, ?, ?, ?, ?)</foreach>
`,
    findByVersion: `SELECT version, path, content_hash, status, mtime_ms, source
       FROM vfs_revision
       WHERE version = #{version}
`,
    findByPathAndVersion: `SELECT version, path, content_hash, status, mtime_ms, source
       FROM vfs_revision
       WHERE path = #{path} AND version = #{version}
`,
    findMetaByPathAndVersion: `SELECT status, content_hash
       FROM vfs_revision
       WHERE path = #{path} AND version = #{version}
`,
    findMetasByPathVersions: `SELECT path, version, status, content_hash
       FROM vfs_revision
       WHERE <foreach collection="pairs" item="p" separator=" OR ">(path = #{p.path} AND version = #{p.version})</foreach>
`,
    listByPath: `SELECT version, status, content_hash, mtime_ms, source
       FROM vfs_revision
       WHERE path = #{path}
       ORDER BY version
`,
    findLatestByPaths: `SELECT r.path AS path, r.version AS version, r.status AS status, r.content_hash AS content_hash, r.mtime_ms AS mtime_ms, r.source AS source
       FROM vfs_revision r
       JOIN (SELECT path, MAX(version) AS max_version
               FROM vfs_revision
              WHERE path IN (<foreach collection="paths" item="p" separator=", ">#{p}</foreach>)
              GROUP BY path) m
         ON m.path = r.path AND m.max_version = r.version
`,
    maxVersionUnderPrefix: `SELECT MAX(version) AS max_version
       FROM vfs_revision
       WHERE path >= #{rootPath} AND path < #{rangeEnd}
`,
    listVersionsUnderPrefix: `SELECT version
       FROM vfs_revision
       WHERE path >= #{rootPath} AND path < #{rangeEnd}
`,
    deleteByVersions: `DELETE FROM vfs_revision
       WHERE version IN (<foreach collection="versions" item="v" separator=", ">#{v}</foreach>)
         AND version NOT IN (SELECT head_version FROM vfs_entry WHERE head_version > 0)
         AND NOT EXISTS (
           SELECT 1 FROM checkpoint_record cr
           WHERE cr.record_hash IN (SELECT DISTINCT record_hash FROM message_checkpoint)
             AND (instr(cr.payload, char(30) || vfs_revision.version || char(31)) > 0
                  OR substr(cr.payload, 1, length(vfs_revision.version) + 1) = (vfs_revision.version || char(31)))
         )
`,
    deleteVersionsAfter: `DELETE FROM vfs_revision
       WHERE path = #{path} AND version > #{version}
`,
    deleteUnderPrefix: `DELETE FROM vfs_revision
       WHERE path >= #{rootPath} AND path < #{rangeEnd}
`,
    listAllPathVersions: `SELECT version, path, status
       FROM vfs_revision
       ORDER BY path, version
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const VfsRevisionSqlParams = {
    selectMaxVersion: [],
    append: ["version", "path", "contentHash", "status", "mtimeMs", "source"],
    appendMany: [],
    findByVersion: ["version"],
    findByPathAndVersion: ["path", "version"],
    findMetaByPathAndVersion: ["path", "version"],
    findMetasByPathVersions: [],
    listByPath: ["path"],
    findLatestByPaths: ["p"],
    maxVersionUnderPrefix: ["rootPath", "rangeEnd"],
    listVersionsUnderPrefix: ["rootPath", "rangeEnd"],
    deleteByVersions: ["v"],
    deleteVersionsAfter: ["path", "version"],
    deleteUnderPrefix: ["rootPath", "rangeEnd"],
    listAllPathVersions: [],
} as const;
