/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/vfs-revision.mapper.xml 生成，勿手改。
 * namespace=vfs_revision；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/sql/vfs
 */

export const VfsRevisionSql = {
    insert: `INSERT INTO vfs_revision (version, path, content_hash, status, mtime_ms, source) VALUES <foreach collection="rows" item="row" separator=",">(?, ?, ?, ?, ?, ?)</foreach>
`,
    queryByParams: `SELECT version, path, status, mtime_ms, content_hash, source, rowid AS seq
    FROM vfs_revision
    <where>
      <if test="version != null"> AND CAST(version AS TEXT) = #{version}</if>
      <if test="path != null"> AND path = #{path}</if>
      <if test="pairs != null and pairs.length != 0"> AND (path, CAST(version AS TEXT)) IN <foreach collection="pairs" item="p" in="json" fields="path, version"> </foreach></if>
    </where>
    ORDER BY path, rowid
`,
    queryLatestByPaths: `SELECT r.version AS version, r.path AS path, r.status AS status, r.mtime_ms AS mtime_ms, r.content_hash AS content_hash, r.source AS source, r.rowid AS seq
    FROM vfs_revision r
    JOIN (SELECT path, MAX(rowid) AS max_rowid
          FROM vfs_revision
          WHERE path IN <foreach collection="paths" item="p" in="json"> </foreach>
          GROUP BY path) latest ON latest.path = r.path AND latest.max_rowid = r.rowid
`,
    copyByPrefix: `INSERT INTO vfs_revision (version, path, content_hash, status, mtime_ms, source)
    SELECT r.version,
           #{toPrefix} || substr(r.path, length(#{fromPrefix}) + 1),
           r.content_hash,
           r.status,
           r.mtime_ms,
           r.source
    FROM vfs_revision r
    WHERE r.path >= #{fromPrefix} AND r.path < #{rangeEnd}
    ORDER BY r.rowid
`,
    queryMaxVersionInRange: `SELECT MAX(version)
    FROM vfs_revision
    WHERE path >= #{rootPath} AND path < #{rangeEnd}
`,
    deleteByParams: `DELETE FROM vfs_revision
    <where>
      <if test="pairs != null and pairs.length != 0">
        AND (path, CAST(version AS TEXT)) IN <foreach collection="pairs" item="p" in="json" fields="path, version"> </foreach>
        AND NOT EXISTS (
          SELECT 1 FROM vfs_entry e
          WHERE e.path = vfs_revision.path
            AND CAST(e.head_version AS TEXT) = CAST(vfs_revision.version AS TEXT)
        )
      </if>
      <if test="versions != null and versions.length != 0">
        AND CAST(version AS TEXT) IN <foreach collection="versions" item="v" in="json"> </foreach>
        AND NOT EXISTS (
          SELECT 1 FROM vfs_entry e
          WHERE e.path = vfs_revision.path
            AND CAST(e.head_version AS TEXT) = CAST(vfs_revision.version AS TEXT)
        )
      </if>
      <if test="rootPath != null and rangeEnd != null"> AND path >= #{rootPath} AND path < #{rangeEnd}</if>
    </where>
`,
    deleteAfterVersion: `DELETE FROM vfs_revision
    WHERE path >= #{rootPath} AND path < #{rangeEnd} AND version > #{cutVersion}
`,
    updatePath: `UPDATE vfs_revision SET path = #{to} WHERE path = #{from}
`,
    updatePathByPrefix: `UPDATE vfs_revision
       SET path = #{to} || substr(path, length(#{from}) + 1)
     WHERE path >= #{from} AND path < #{rangeEnd}
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const VfsRevisionSqlParams = {
    insert: [],
    queryByParams: ["version", "path"],
    queryLatestByPaths: [],
    copyByPrefix: ["toPrefix", "fromPrefix", "rangeEnd"],
    queryMaxVersionInRange: ["rootPath", "rangeEnd"],
    deleteByParams: ["rootPath", "rangeEnd"],
    deleteAfterVersion: ["rootPath", "rangeEnd", "cutVersion"],
    updatePath: ["to", "from"],
    updatePathByPrefix: ["to", "from", "rangeEnd"],
} as const;
