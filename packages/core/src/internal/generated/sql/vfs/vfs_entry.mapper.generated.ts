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
           copy.entry_kind, copy.content_hash, 0, copy.mtime_ms, copy.rule_json
      FROM (
        SELECT #{toPrefix} || substr(path, length(#{fromPrefix}) + 1) AS new_path,
               entry_kind, content_hash, mtime_ms, rule_json
          FROM vfs_entry
         WHERE path >= #{fromPrefix} AND path < #{rangeEnd}
      ) AS copy
`,
    findContentIssueByPrefix: `SELECT issue, path, content_hash
      FROM (
        SELECT 'missing_hash' AS issue, path, NULL AS content_hash
          FROM vfs_entry
         WHERE path >= #{rootPath} AND path < #{rangeEnd}
           AND entry_kind = 'file' AND content_hash IS NULL
        UNION ALL
        SELECT 'missing_blob' AS issue, path, content_hash
          FROM vfs_entry
         WHERE path >= #{rootPath} AND path < #{rangeEnd}
           AND entry_kind = 'file' AND content_hash IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM vfs_content_blob b WHERE b.content_hash = vfs_entry.content_hash)
        UNION ALL
        SELECT 'missing_blob' AS issue, path, content_hash
          FROM vfs_revision
         WHERE path >= #{rootPath} AND path < #{rangeEnd}
           AND content_hash IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM vfs_content_blob b WHERE b.content_hash = vfs_revision.content_hash)
      )
     ORDER BY CASE issue WHEN 'missing_hash' THEN 0 ELSE 1 END, path
     LIMIT 1
`,
    deleteByParams: `DELETE FROM vfs_entry
    <where>
      <if test="paths != null and paths.length != 0"> AND path IN <foreach collection="paths" item="p" in="json"> </foreach></if>
      <if test="rootPath != null and rangeEnd != null"> AND path >= #{rootPath} AND path < #{rangeEnd}</if>
    </where>
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const VfsEntrySqlParams = {
    list: ["path", "parentPath", "rootPath", "rangeEnd", "entryKind", "limit"],
    insert: [],
    update: ["newPath", "newPrefix", "oldPrefix", "ruleJson", "headVersion", "mtimeMs", "contentHash", "path", "rangeEnd"],
    updateByPaths: ["rowsJson"],
    copyByPrefix: ["toPrefix", "fromPrefix", "rangeEnd"],
    findContentIssueByPrefix: ["rootPath", "rangeEnd"],
    deleteByParams: ["rootPath", "rangeEnd"],
} as const;
