/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/vfs-content-store.mapper.xml 生成，勿手改。
 * namespace=vfs_content_store；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/sql/vfs
 */

export const VfsContentStoreSql = {
    putSelectExisting: `SELECT content_hash
    FROM vfs_content_blob
    WHERE content_hash = #{contentHash}
`,
    putInsert: `INSERT INTO vfs_content_blob (content_hash, encoding, bytes, byte_len)
         VALUES (#{contentHash}, #{encoding}, #{bytes}, #{byteLen})
`,
    putMany: `INSERT OR IGNORE INTO vfs_content_blob (content_hash, encoding, bytes, byte_len) VALUES <foreach collection="rows" item="row" separator=",">(?, ?, ?, ?)</foreach>
`,
    get: `SELECT encoding, bytes
    FROM vfs_content_blob
    WHERE content_hash = #{contentHash}
`,
    getMany: `SELECT content_hash, encoding, bytes
    FROM vfs_content_blob
    WHERE content_hash IN (<foreach collection="hashes" item="h" separator=",">#{h}</foreach>)
`,
    findExistingBlobHashes: `SELECT content_hash
    FROM vfs_content_blob
    WHERE content_hash IN (<foreach collection="hashes" item="h" separator=",">#{h}</foreach>)
`,
    ensureBlob: `SELECT content_hash FROM vfs_content_blob WHERE content_hash = #{contentHash}
`,
    gcBlobs: `DELETE FROM vfs_content_blob WHERE content_hash NOT IN (
        SELECT content_hash FROM vfs_entry WHERE content_hash IS NOT NULL
        UNION
        SELECT content_hash FROM vfs_revision WHERE content_hash IS NOT NULL
      )
`,
    findContentSizeByPathBlobBytes: `SELECT byte_len FROM vfs_content_blob
         WHERE content_hash = #{contentHash}
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const VfsContentStoreSqlParams = {
    putSelectExisting: ["contentHash"],
    putInsert: ["contentHash", "encoding", "bytes", "byteLen"],
    putMany: [],
    get: ["contentHash"],
    getMany: ["h"],
    findExistingBlobHashes: ["h"],
    ensureBlob: ["contentHash"],
    gcBlobs: [],
    findContentSizeByPathBlobBytes: ["contentHash"],
} as const;
