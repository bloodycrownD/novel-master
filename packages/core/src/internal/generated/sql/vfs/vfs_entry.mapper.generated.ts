/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/vfs-entry.mapper.xml 生成，勿手改。
 * namespace=vfs_entry；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/sql/vfs
 */

export const VfsEntrySql = {
    findByPath: `SELECT entry_id, path, content_hash, head_version, mtime_ms, entry_kind, rule_json
       FROM vfs_entry WHERE path = #{path}
`,
    findContentHash: `SELECT content_hash, entry_kind, mtime_ms FROM vfs_entry WHERE path = #{path}
`,
    selectHeadVersionByPath: `SELECT head_version FROM vfs_entry WHERE path = #{path}
`,
    findContentHashesByPaths: `SELECT path, content_hash, entry_kind
    FROM vfs_entry
    WHERE path IN (<foreach collection="paths" item="p" separator=", ">#{p}</foreach>)
`,
    findExistingPaths: `SELECT path
    FROM vfs_entry
    WHERE path IN (<foreach collection="paths" item="p" separator=", ">#{p}</foreach>)
`,
    findEntryHeadersByPaths: `SELECT path, entry_kind, mtime_ms, head_version, rule_json, content_hash
    FROM vfs_entry
    WHERE path IN (<foreach collection="paths" item="p" separator=", ">#{p}</foreach>)
`,
    listByParent: `SELECT entry_id, path, entry_kind, content_hash, head_version, mtime_ms, rule_json
       FROM vfs_entry
       WHERE parent_path = #{parentPath}
       ORDER BY path
`,
    listSubtree: `SELECT entry_id, path, entry_kind, content_hash, head_version, mtime_ms, rule_json
       FROM vfs_entry
       WHERE path >= #{rootPath} AND path < #{rangeEnd}
       ORDER BY path
`,
    listFileHeadsUnderSubtree: `SELECT entry_id, path, content_hash, head_version, mtime_ms, rule_json
       FROM vfs_entry
       WHERE entry_kind = 'file'
         AND path >= #{rootPath} AND path < #{rangeEnd}
       ORDER BY path
`,
    listDirectoryPathsUnderSubtree: `SELECT path FROM vfs_entry
       WHERE entry_kind = 'directory'
         AND path >= #{rootPath} AND path < #{rangeEnd}
       ORDER BY path
`,
    listFileContentsUnderSubtree: `SELECT e.path AS path, b.encoding AS encoding, b.bytes AS bytes
       FROM vfs_entry e
       JOIN vfs_content_blob b ON b.content_hash = e.content_hash
       WHERE e.entry_kind = 'file'
         AND e.path >= #{rootPath} AND e.path < #{rangeEnd}
       ORDER BY e.path
`,
    listFileContentsByPaths: `SELECT e.path AS path, b.encoding AS encoding, b.bytes AS bytes
       FROM vfs_entry e
       JOIN vfs_content_blob b ON b.content_hash = e.content_hash
       WHERE e.entry_kind = 'file'
         AND e.path IN (<foreach collection="paths" item="p" separator=", ">#{p}</foreach>)
       ORDER BY e.path
`,
    deleteChildProbe: `SELECT 1 FROM vfs_entry
         WHERE path >= #{rootPath} AND path < #{rangeEnd}
           AND path <> #{rootPath}
         LIMIT 1
`,
    deleteExact: `DELETE FROM vfs_entry WHERE path = #{path}
`,
    deleteSubtree: `DELETE FROM vfs_entry
       WHERE path >= #{rootPath} AND path < #{rangeEnd}
`,
    insertFileEntry: `INSERT INTO vfs_entry (path, parent_path, entry_kind, content_hash, head_version, mtime_ms)
       VALUES (#{path},
               CASE WHEN #{path} = '/' THEN ''
                    WHEN instr(substr(#{path}, 2), '/') = 0 THEN '/'
                    ELSE rtrim(rtrim(#{path}, replace(#{path}, '/', '')), '/') END,
               'file', #{contentHash}, #{headVersion}, #{mtimeMs})
`,
    insertDirectoryEntry: `INSERT INTO vfs_entry (path, parent_path, entry_kind, content_hash, head_version, mtime_ms)
       VALUES (#{path},
               CASE WHEN #{path} = '/' THEN ''
                    WHEN instr(substr(#{path}, 2), '/') = 0 THEN '/'
                    ELSE rtrim(rtrim(#{path}, replace(#{path}, '/', '')), '/') END,
               'directory', NULL, 0, #{mtimeMs})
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
    updateRuleJson: `UPDATE vfs_entry SET rule_json = #{ruleJson} WHERE path = #{path}
`,
    updateHeadVersion: `UPDATE vfs_entry SET head_version = #{headVersion} WHERE path = #{path}
`,
    updateMtimeMs: `UPDATE vfs_entry SET mtime_ms = #{mtimeMs} WHERE path = #{path}
`,
    updateHead: `UPDATE vfs_entry
       SET content_hash = #{contentHash},
           head_version = #{headVersion},
           mtime_ms = #{mtimeMs}
       WHERE path = #{path} AND entry_kind = 'file'
`,
    setHeadsContentHash: `UPDATE vfs_entry
       SET head_version = CASE path <foreach collection="rows" item="r">WHEN #{r.path} THEN #{r.version} </foreach>ELSE head_version END,
           content_hash = CASE path <foreach collection="rows" item="r">WHEN #{r.path} THEN #{r.contentHash} </foreach>ELSE content_hash END,
           mtime_ms = CASE path <foreach collection="rows" item="r">WHEN #{r.path} THEN #{r.mtimeMs} </foreach>ELSE mtime_ms END
     WHERE path IN (<foreach collection="rows" item="r" separator=", ">#{r.path}</foreach>)
`,
    updateContentHashAndMtime: `UPDATE vfs_entry
       SET content_hash = #{contentHash},
           mtime_ms = #{mtimeMs}
     WHERE path = #{path} AND entry_kind = 'file'
`,
    reviveEntryAtPath: `INSERT INTO vfs_entry (path, parent_path, entry_kind, content_hash, head_version, mtime_ms)
       VALUES (#{path},
               CASE WHEN #{path} = '/' THEN ''
                    WHEN instr(substr(#{path}, 2), '/') = 0 THEN '/'
                    ELSE rtrim(rtrim(#{path}, replace(#{path}, '/', '')), '/') END,
               'file', #{contentHash}, #{headVersion}, #{mtimeMs})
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
    findByPath: ["path"],
    findContentHash: ["path"],
    selectHeadVersionByPath: ["path"],
    findContentHashesByPaths: ["p"],
    findExistingPaths: ["p"],
    findEntryHeadersByPaths: ["p"],
    listByParent: ["parentPath"],
    listSubtree: ["rootPath", "rangeEnd"],
    listFileHeadsUnderSubtree: ["rootPath", "rangeEnd"],
    listDirectoryPathsUnderSubtree: ["rootPath", "rangeEnd"],
    listFileContentsUnderSubtree: ["rootPath", "rangeEnd"],
    listFileContentsByPaths: ["p"],
    deleteChildProbe: ["rootPath", "rangeEnd"],
    deleteExact: ["path"],
    deleteSubtree: ["rootPath", "rangeEnd"],
    insertFileEntry: ["path", "contentHash", "headVersion", "mtimeMs"],
    insertDirectoryEntry: ["path", "mtimeMs"],
    batchInsertFileEntriesWithHash: [],
    batchInsertDirectoryEntries: [],
    updateRuleJson: ["ruleJson", "path"],
    updateHeadVersion: ["headVersion", "path"],
    updateMtimeMs: ["mtimeMs", "path"],
    updateHead: ["contentHash", "headVersion", "mtimeMs", "path"],
    setHeadsContentHash: [],
    updateContentHashAndMtime: ["contentHash", "mtimeMs", "path"],
    reviveEntryAtPath: ["path", "contentHash", "headVersion", "mtimeMs"],
    renamePath: ["newPath", "oldPath"],
    renamePrefix: ["newPrefix", "oldPrefix", "rangeEnd"],
} as const;
