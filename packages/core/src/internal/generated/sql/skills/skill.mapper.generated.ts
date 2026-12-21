/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/skill.mapper.xml 生成，勿手改。
 * namespace=skill；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/sql/skills
 */

export const SkillSql = {
    querySkills: `SELECT substr(d.path, length(#{rootPrefix}) + 1) AS name,
           f.content_hash AS content_hash,
           f.head_version AS head_version,
           c.encoding AS encoding,
           c.bytes AS bytes
    FROM vfs_entry d
    LEFT JOIN vfs_entry f ON f.path = d.path || '/SKILL.md' AND f.entry_kind = 'file'
    LEFT JOIN vfs_content_blob c ON c.content_hash = f.content_hash
    WHERE d.path GLOB #{dirGlob} AND d.entry_kind = 'directory'
    ORDER BY d.path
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
export const SkillSqlParams = {
    querySkills: ["rootPrefix", "dirGlob"],
    insertContent: ["contentHash", "encoding", "bytes", "byteLen"],
    updateEntry: ["contentHash", "mtimeMs", "path"],
} as const;
