/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/vfs-revision.mapper.xml 生成，勿手改。
 * namespace=vfs_revision；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/sql/vfs
 */

export const VfsRevisionSql = {
    queryMaxVersion: `SELECT MAX(version) AS max_version FROM vfs_revision
    <where>
      <if test="rootPath != null and rangeEnd != null"> AND path >= #{rootPath} AND path < #{rangeEnd}</if>
    </where>
`,
    insert: `INSERT INTO vfs_revision (version, path, content_hash, status, mtime_ms, source) VALUES <foreach collection="rows" item="row" separator=",">(?, ?, ?, ?, ?, ?)</foreach>
`,
    queryByParams: `SELECT version, path, content_hash, status, mtime_ms, source
       FROM vfs_revision
    <where>
      <if test="version != null"> AND version = #{version}</if>
      <if test="path != null"> AND path = #{path}</if>
      <if test="pairs != null and pairs.length != 0"> AND (path, version) IN <foreach collection="pairs" item="p" in="json" fields="path, version"> </foreach></if>
    </where>
    ORDER BY path, version
`,
    queryLatestByPaths: `SELECT r.path AS path, r.version AS version, r.status AS status, r.content_hash AS content_hash, r.mtime_ms AS mtime_ms, r.source AS source
       FROM vfs_revision r
       JOIN (SELECT path, MAX(version) AS max_version
               FROM vfs_revision
              WHERE path IN <foreach collection="paths" item="p" in="json"> </foreach>
              GROUP BY path) m
         ON m.path = r.path AND m.max_version = r.version
`,
    insertCopyMap: `INSERT INTO temp.tmp_vfs_revision_copy_map (old_version, new_version)
    SELECT r.version,
           (SELECT COALESCE(MAX(version), 0) FROM vfs_revision) + ROW_NUMBER() OVER (ORDER BY r.version)
      FROM vfs_revision r
     WHERE r.path >= #{fromPrefix} AND r.path < #{rangeEnd}
`,
    copyByPrefix: `INSERT INTO vfs_revision (version, path, content_hash, status, mtime_ms, source)
    SELECT map.new_version,
           #{toPrefix} || substr(r.path, length(#{fromPrefix}) + 1),
           r.content_hash, r.status, r.mtime_ms, r.source
      FROM vfs_revision r
      JOIN temp.tmp_vfs_revision_copy_map map ON map.old_version = r.version
     WHERE r.path >= #{fromPrefix} AND r.path < #{rangeEnd}
     ORDER BY map.new_version
`,
    updateHeadVersionFromCopyMap: `UPDATE vfs_entry AS target
       SET head_version = map.new_version
      FROM vfs_entry AS source
      JOIN temp.tmp_vfs_revision_copy_map AS map ON map.old_version = source.head_version
     WHERE source.path >= #{fromPrefix} AND source.path < #{fromRangeEnd}
       AND target.path = #{toPrefix} || substr(source.path, length(#{fromPrefix}) + 1)
       AND target.path >= #{toPrefix} AND target.path < #{toRangeEnd}
       AND source.head_version != 0
`,
    listCopyMap: `SELECT old_version, new_version FROM temp.tmp_vfs_revision_copy_map
`,
    deleteByParams: `DELETE FROM vfs_revision
    <where>
      <if test="versions != null and versions.length != 0"> AND version IN <foreach collection="versions" item="v" in="json"> </foreach>
         AND version NOT IN (SELECT head_version FROM vfs_entry WHERE head_version > 0)
         AND NOT EXISTS (
           SELECT 1 FROM checkpoint_record cr
           WHERE cr.record_hash IN (SELECT DISTINCT checkpoint_record_hash FROM chat_message WHERE checkpoint_record_hash IS NOT NULL)
             AND (instr(cr.payload, char(30) || vfs_revision.version || char(31)) > 0
                  OR substr(cr.payload, 1, length(vfs_revision.version) + 1) = (vfs_revision.version || char(31)))
         )</if>
      <if test="path != null"> AND path = #{path}</if>
      <if test="afterVersion != null"> AND version > #{afterVersion}</if>
      <if test="rootPath != null and rangeEnd != null"> AND path >= #{rootPath} AND path < #{rangeEnd}</if>
    </where>
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const VfsRevisionSqlParams = {
    queryMaxVersion: ["rootPath", "rangeEnd"],
    insert: [],
    queryByParams: ["version", "path"],
    queryLatestByPaths: [],
    insertCopyMap: ["fromPrefix", "rangeEnd"],
    copyByPrefix: ["toPrefix", "fromPrefix", "rangeEnd"],
    updateHeadVersionFromCopyMap: ["fromPrefix", "fromRangeEnd", "toPrefix", "toRangeEnd"],
    listCopyMap: [],
    deleteByParams: ["path", "afterVersion", "rootPath", "rangeEnd"],
} as const;
