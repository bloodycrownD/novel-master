-- vfs_content_blob 表 DDL（内容寻址 + zlib + blob 引用计数）。
-- 'ref_count' 列由 3 个 revision 触发器维护（INSERT +1 / DELETE -1 / UPDATE 转移），
-- 归零时触发器自动删 blob 行（守卫要求「无 vfs_entry.content_hash 引用」），用于
-- blob 存储回收。旧 vfs_revision.ref_count（应用层可达性账本）已随统一路径重做退役，
-- 版本引用改由 version-cleanup 现算——blob 行存在 ⟺ ref_count > 0 或被 entry 引用。

CREATE TABLE IF NOT EXISTS vfs_content_blob (
  content_hash TEXT NOT NULL PRIMARY KEY,
  encoding TEXT NOT NULL CHECK (encoding IN ('zlib', 'zlib-b64')),
  bytes BLOB NOT NULL,
  byte_len INTEGER NOT NULL,
  ref_count INTEGER NOT NULL DEFAULT 0 CHECK (ref_count >= 0)
) WITHOUT ROWID;
