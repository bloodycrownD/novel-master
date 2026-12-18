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
      <if test="entryKind != null"> AND entry_kind = #{entryKind}</if>
    </where>
    ORDER BY path
    <if test="limit != null">LIMIT #{limit}</if>
`,
    insert: `INSERT INTO vfs_entry (path, parent_path, entry_kind, content_hash, head_version, mtime_ms, rule_json)
       VALUES (#{path},
               CASE WHEN #{path} = '/' THEN ''
                    WHEN instr(substr(#{path}, 2), '/') = 0 THEN '/'
                    ELSE rtrim(rtrim(#{path}, replace(#{path}, '/', '')), '/') END,
               #{entryKind}, #{contentHash}, #{headVersion}, #{mtimeMs}, #{ruleJson})
`,
    insertBatch: `INSERT INTO vfs_entry (path, parent_path, entry_kind, content_hash, head_version, mtime_ms, rule_json)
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
       SET head_version = CASE path <foreach collection="rows" item="r">WHEN #{r.path} THEN #{r.version} </foreach>ELSE head_version END,
           content_hash = CASE path <foreach collection="rows" item="r">WHEN #{r.path} THEN #{r.contentHash} </foreach>ELSE content_hash END,
           mtime_ms = CASE path <foreach collection="rows" item="r">WHEN #{r.path} THEN #{r.mtimeMs} </foreach>ELSE mtime_ms END
     WHERE path IN (<foreach collection="rows" item="r" separator=", ">#{r.path}</foreach>)
`,
    deleteBy: `DELETE FROM vfs_entry
    <where>
      <if test="path != null"> AND path = #{path}</if>
      <if test="rootPath != null and rangeEnd != null"> AND path >= #{rootPath} AND path < #{rangeEnd}</if>
    </where>
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const VfsEntrySqlParams = {
    list: ["path", "p", "parentPath", "rootPath", "rangeEnd", "entryKind", "limit"],
    insert: ["path", "entryKind", "contentHash", "headVersion", "mtimeMs", "ruleJson"],
    insertBatch: [],
    update: ["newPath", "newPrefix", "oldPrefix", "ruleJson", "headVersion", "mtimeMs", "contentHash", "path", "rangeEnd"],
    updateByPaths: [],
    deleteBy: ["path", "rootPath", "rangeEnd"],
} as const;
