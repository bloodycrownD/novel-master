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
      <if test="paths != null"> AND path IN (<foreach collection="paths" item="p" separator=", ">#{p}</foreach>)</if>
      <if test="parentPath != null"> AND parent_path = #{parentPath}</if>
      <if test="rootPath != null and rangeEnd != null"> AND path >= #{rootPath} AND path < #{rangeEnd}</if>
    </where>
    ORDER BY path
    <if test="limit != null">LIMIT #{limit}</if>
`,
    deleteExact: `DELETE FROM vfs_entry WHERE path = #{path}
`,
    deleteSubtree: `DELETE FROM vfs_entry
       WHERE path >= #{rootPath} AND path < #{rangeEnd}
`,
    insert: `INSERT INTO vfs_entry (path, parent_path, entry_kind, content_hash, head_version, mtime_ms, rule_json)
       VALUES (#{path},
               CASE WHEN #{path} = '/' THEN ''
                    WHEN instr(substr(#{path}, 2), '/') = 0 THEN '/'
                    ELSE rtrim(rtrim(#{path}, replace(#{path}, '/', '')), '/') END,
               #{entryKind}, #{contentHash}, #{headVersion}, #{mtimeMs}, #{ruleJson})
`,
    batchInsertFileEntriesWithHash: `INSERT INTO vfs_entry (path, parent_path, entry_kind, content_hash, head_version, mtime_ms, rule_json)
    VALUES (?, CASE WHEN ? = '/' THEN '' WHEN instr(substr(?, 2), '/') = 0 THEN '/'
                    ELSE rtrim(rtrim(?, replace(?, '/', '')), '/') END,
            'file', ?, ?, ?, ?)
`,
    batchInsertDirectoryEntries: `INSERT INTO vfs_entry (path, parent_path, entry_kind, content_hash, head_version, mtime_ms, rule_json)
    VALUES (?, CASE WHEN ? = '/' THEN '' WHEN instr(substr(?, 2), '/') = 0 THEN '/'
                    ELSE rtrim(rtrim(?, replace(?, '/', '')), '/') END,
            'directory', NULL, 0, ?, ?)
`,
    update: `UPDATE vfs_entry
    <trim prefix="SET " suffixOverrides=",">
      <if test="ruleJson !== undefined">rule_json = #{ruleJson},</if>
      <if test="headVersion !== undefined">head_version = #{headVersion},</if>
      <if test="mtimeMs !== undefined">mtime_ms = #{mtimeMs},</if>
      <if test="contentHash !== undefined">content_hash = #{contentHash},</if>
    </trim>
    WHERE path = #{path}<if test="fileOnly === true"> AND entry_kind = 'file'</if>
`,
    setHeadsContentHash: `UPDATE vfs_entry
       SET head_version = CASE path <foreach collection="rows" item="r">WHEN #{r.path} THEN #{r.version} </foreach>ELSE head_version END,
           content_hash = CASE path <foreach collection="rows" item="r">WHEN #{r.path} THEN #{r.contentHash} </foreach>ELSE content_hash END,
           mtime_ms = CASE path <foreach collection="rows" item="r">WHEN #{r.path} THEN #{r.mtimeMs} </foreach>ELSE mtime_ms END
     WHERE path IN (<foreach collection="rows" item="r" separator=", ">#{r.path}</foreach>)
`,
    renamePath: `UPDATE vfs_entry
       SET path = #{newPath},
           parent_path = CASE WHEN #{newPath} = '/' THEN ''
                              WHEN instr(substr(#{newPath}, 2), '/') = 0 THEN '/'
                              ELSE rtrim(rtrim(#{newPath}, replace(#{newPath}, '/', '')), '/') END
       WHERE path = #{oldPath}
`,
    renamePrefix: `UPDATE vfs_entry
       SET path = #{newPrefix} || substr(path, length(#{oldPrefix}) + 1),
           parent_path = CASE WHEN (#{newPrefix} || substr(path, length(#{oldPrefix}) + 1)) = '/' THEN ''
                              WHEN instr(substr(#{newPrefix} || substr(path, length(#{oldPrefix}) + 1), 2), '/') = 0 THEN '/'
                              ELSE rtrim(rtrim(#{newPrefix} || substr(path, length(#{oldPrefix}) + 1), replace(#{newPrefix} || substr(path, length(#{oldPrefix}) + 1), '/', '')), '/') END
       WHERE path >= #{oldPrefix} AND path < #{rangeEnd}
`,
} as const;

/** <sql id> 片段原样导出（供 base repository 的结构化拼装等非语句消费）。 */
export const VfsEntrySqlFragments = {
    renamedPath: `#{newPrefix} || substr(path, length(#{oldPrefix}) + 1)
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const VfsEntrySqlParams = {
    list: ["path", "p", "parentPath", "rootPath", "rangeEnd", "limit"],
    deleteExact: ["path"],
    deleteSubtree: ["rootPath", "rangeEnd"],
    insert: ["path", "entryKind", "contentHash", "headVersion", "mtimeMs", "ruleJson"],
    batchInsertFileEntriesWithHash: [],
    batchInsertDirectoryEntries: [],
    update: ["ruleJson", "headVersion", "mtimeMs", "contentHash", "path"],
    setHeadsContentHash: [],
    renamePath: ["newPath", "oldPath"],
    renamePrefix: ["newPrefix", "oldPrefix", "rangeEnd"],
} as const;
