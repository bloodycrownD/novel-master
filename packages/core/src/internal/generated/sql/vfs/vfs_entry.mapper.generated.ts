/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/vfs-entry.mapper.xml 生成，勿手改。
 * namespace=vfs_entry；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/sql/vfs
 */

export const VfsEntrySql = {
    list: `SELECT entry_id, path, entry_kind, content_hash, head_version, mtime_ms, rule_json
       FROM vfs_entry
    <where>
      <if test="path != null"> AND path = #{path}</if>
      <if test="paths != null and paths.length != 0"> AND path IN <foreach collection="paths" item="p" in="json"> </foreach></if>
      <if test="parentPath != null"> AND parent_path = #{parentPath}</if>
      <if test="rootPath != null and rangeEnd != null"> AND path >= #{rootPath} AND path < #{rangeEnd}</if>
      <if test="entryKind != null"> AND entry_kind = #{entryKind}</if>
    </where>
    ORDER BY path
    <if test="limit != null">LIMIT #{limit}</if>
`,
    insert: `INSERT INTO vfs_entry (path, parent_path, entry_kind, content_hash, head_version, mtime_ms, rule_json)
    VALUES (?, CASE WHEN ? = '/' THEN '' WHEN instr(substr(?, 2), '/') = 0 THEN '/'
                    ELSE rtrim(rtrim(?, replace(?, '/', '')), '/') END,
            ?, ?, ?, ?, ?)
`,
    update: `UPDATE vfs_entry
    <trim prefix="SET " suffixOverrides=",">
      <if test="newPath !== undefined">path = #{newPath},
           parent_path = CASE WHEN #{newPath} = '/' THEN ''
                              WHEN instr(substr(#{newPath}, 2), '/') = 0 THEN '/'
                              ELSE rtrim(rtrim(#{newPath}, replace(#{newPath}, '/', '')), '/') END,</if>
      <if test="newPrefix !== undefined">path = #{newPrefix} || substr(path, length(#{oldPrefix}) + 1),
           parent_path = CASE WHEN (#{newPrefix} || substr(path, length(#{oldPrefix}) + 1)) = '/' THEN ''
                              WHEN instr(substr(#{newPrefix} || substr(path, length(#{oldPrefix}) + 1), 2), '/') = 0 THEN '/'
                              ELSE rtrim(rtrim(#{newPrefix} || substr(path, length(#{oldPrefix}) + 1), replace(#{newPrefix} || substr(path, length(#{oldPrefix}) + 1), '/', '')), '/') END,</if>
      <if test="ruleJson !== undefined">rule_json = #{ruleJson},</if>
      <if test="headVersion !== undefined">head_version = #{headVersion},</if>
      <if test="mtimeMs !== undefined">mtime_ms = #{mtimeMs},</if>
      <if test="contentHash !== undefined">content_hash = #{contentHash},</if>
    </trim>
    <where>
      <if test="path != null"> AND path = #{path}</if>
      <if test="oldPrefix != null and rangeEnd != null"> AND path >= #{oldPrefix} AND path < #{rangeEnd}</if>
      <if test="fileOnly === true"> AND entry_kind = 'file'</if>
    </where>
`,
    updateByPaths: `UPDATE vfs_entry
       SET head_version = json_extract(j.value, '$.version'),
           content_hash = json_extract(j.value, '$.contentHash'),
           mtime_ms = json_extract(j.value, '$.mtimeMs')
      FROM json_each(#{rowsJson}) AS j
     WHERE vfs_entry.path = json_extract(j.value, '$.path')
`,
    copyByPrefix: `INSERT INTO vfs_entry (path, parent_path, entry_kind, content_hash, head_version, mtime_ms, rule_json)
    SELECT copy.new_path,
           CASE WHEN copy.new_path = '/' THEN ''
                WHEN instr(substr(copy.new_path, 2), '/') = 0 THEN '/'
                ELSE rtrim(rtrim(copy.new_path, replace(copy.new_path, '/', '')), '/') END,
           copy.entry_kind, copy.content_hash, copy.head_version, copy.mtime_ms, copy.rule_json
      FROM (
        SELECT #{toPrefix} || substr(path, length(#{fromPrefix}) + 1) AS new_path,
               entry_kind, content_hash, head_version, mtime_ms, rule_json
          FROM vfs_entry
         WHERE path >= #{fromPrefix} AND path < #{rangeEnd}
      ) AS copy
`,
    deleteByParams: `DELETE FROM vfs_entry
    <where>
      <if test="paths != null and paths.length != 0"> AND path IN <foreach collection="paths" item="p" in="json"> </foreach></if>
      <if test="rootPath != null and rangeEnd != null"> AND path >= #{rootPath} AND path < #{rangeEnd}</if>
    </where>
`,
    deleteFilesWithoutLiveRevision: `DELETE FROM vfs_entry
     WHERE path >= #{rootPath} AND path < #{rangeEnd} AND entry_kind = 'file'
       AND NOT EXISTS (
         SELECT 1 FROM vfs_revision r
          WHERE r.path = vfs_entry.path AND r.status = 'active'
            AND r.version = (SELECT MAX(version) FROM vfs_revision r2 WHERE r2.path = vfs_entry.path)
       )
`,
    pointHeadsToLatestRevision: `UPDATE vfs_entry
       SET head_version = (SELECT r.version FROM vfs_revision r WHERE r.path = vfs_entry.path ORDER BY r.version DESC LIMIT 1),
           content_hash = (SELECT r.content_hash FROM vfs_revision r WHERE r.path = vfs_entry.path ORDER BY r.version DESC LIMIT 1),
           mtime_ms = (SELECT r.mtime_ms FROM vfs_revision r WHERE r.path = vfs_entry.path ORDER BY r.version DESC LIMIT 1)
     WHERE path >= #{rootPath} AND path < #{rangeEnd} AND entry_kind = 'file'
       AND EXISTS (SELECT 1 FROM vfs_revision r WHERE r.path = vfs_entry.path)
`,
    insertFilesFromLatestRevisions: `INSERT INTO vfs_entry (path, parent_path, entry_kind, content_hash, head_version, mtime_ms, rule_json)
    SELECT r.path,
           CASE WHEN instr(substr(r.path, 2), '/') = 0 THEN '/'
                ELSE rtrim(rtrim(r.path, replace(r.path, '/', '')), '/') END,
           'file', r.content_hash, r.version, r.mtime_ms, NULL
      FROM vfs_revision r
     WHERE r.path >= #{rootPath} AND r.path < #{rangeEnd} AND r.status = 'active'
       AND r.version = (SELECT MAX(version) FROM vfs_revision r2 WHERE r2.path = r.path)
       AND NOT EXISTS (SELECT 1 FROM vfs_entry e WHERE e.path = r.path)
`,
    deleteEmptyDirectories: `DELETE FROM vfs_entry
     WHERE path >= #{rootPath} AND path < #{rangeEnd} AND entry_kind = 'directory' AND path != #{rootPath}
       AND NOT EXISTS (
         SELECT 1 FROM vfs_entry f
          WHERE f.entry_kind = 'file' AND f.path >= vfs_entry.path || '/' AND f.path < vfs_entry.path || '0'
       )
`,
    insertMissingDirectories: `INSERT INTO vfs_entry (path, parent_path, entry_kind, content_hash, head_version, mtime_ms, rule_json)
    WITH RECURSIVE dirs(path) AS (
      SELECT parent_path FROM vfs_entry WHERE entry_kind = 'file' AND path >= #{rootPath} AND path < #{rangeEnd}
      UNION
      SELECT CASE WHEN instr(substr(dirs.path, 2), '/') = 0 THEN '/'
                  ELSE rtrim(rtrim(dirs.path, replace(dirs.path, '/', '')), '/') END
        FROM dirs
       WHERE dirs.path != '/' AND dirs.path != ''
    )
    SELECT path,
           CASE WHEN instr(substr(path, 2), '/') = 0 THEN '/'
                ELSE rtrim(rtrim(path, replace(path, '/', '')), '/') END,
           'directory', NULL, NULL, #{mtimeMs}, NULL
      FROM dirs
     WHERE path != '' AND NOT EXISTS (SELECT 1 FROM vfs_entry e WHERE e.path = dirs.path)
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const VfsEntrySqlParams = {
    list: ["path", "parentPath", "rootPath", "rangeEnd", "entryKind", "limit"],
    insert: [],
    update: ["newPath", "newPrefix", "oldPrefix", "ruleJson", "headVersion", "mtimeMs", "contentHash", "path", "rangeEnd"],
    updateByPaths: ["rowsJson"],
    copyByPrefix: ["toPrefix", "fromPrefix", "rangeEnd"],
    deleteByParams: ["rootPath", "rangeEnd"],
    deleteFilesWithoutLiveRevision: ["rootPath", "rangeEnd"],
    pointHeadsToLatestRevision: ["rootPath", "rangeEnd"],
    insertFilesFromLatestRevisions: ["rootPath", "rangeEnd"],
    deleteEmptyDirectories: ["rootPath", "rangeEnd"],
    insertMissingDirectories: ["rootPath", "rangeEnd", "mtimeMs"],
} as const;
