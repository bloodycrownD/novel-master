/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/agent.mapper.xml 生成，勿手改。
 * namespace=agent；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/sql/agents
 */

export const AgentSql = {
    queryByParams: `SELECT e.path AS path,
           e.head_version AS head_version,
           c.encoding AS encoding,
           c.bytes AS bytes
    FROM vfs_entry e
    LEFT JOIN vfs_content_blob c ON c.content_hash = e.content_hash
    WHERE e.entry_kind = 'file'
      AND e.parent_path = #{dirPath}
    <if test="id == null">
      AND e.path GLOB #{fileGlob}
    </if>
    <if test="id != null">
      AND e.path = #{filePath}
    </if>
    ORDER BY e.path
`,
    insertContent: `INSERT OR IGNORE INTO vfs_content_blob (content_hash, encoding, bytes, byte_len)
    VALUES (#{contentHash}, #{encoding}, #{bytes}, #{byteLen})
`,
    updateEntry: `UPDATE vfs_entry
    SET content_hash = #{contentHash}, mtime_ms = #{mtimeMs}
    WHERE path = #{path} AND entry_kind = 'file'
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const AgentSqlParams = {
    queryByParams: ["dirPath", "fileGlob", "filePath"],
    insertContent: ["contentHash", "encoding", "bytes", "byteLen"],
    updateEntry: ["contentHash", "mtimeMs", "path"],
} as const;
