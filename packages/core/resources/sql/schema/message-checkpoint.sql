-- Message checkpoint SQLite DDL（紧凑记录形态）。
-- 锚点行只记 record_hash；「树状态 → 版本号列表」存进 checkpoint_record（payload 为
-- \x1E 分隔条目、每条目 version\x1F相对路径、按路径排序），同一棵树只存一份记录。
-- message_checkpoint_file 指针表随紧凑化退役；存量库锚点表无 record_hash 列，
-- 由 vfs-unified-path-v1 迁移体重建锚点表并聚合指针行落 payload（canonical DDL 的
-- CREATE TABLE IF NOT EXISTS 对老库是 no-op，列补齐走迁移体重建）。

CREATE TABLE IF NOT EXISTS message_checkpoint (
  session_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL,
  record_hash TEXT NOT NULL,
  PRIMARY KEY (session_id, message_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS checkpoint_record (
  record_hash TEXT PRIMARY KEY,   -- 只对 payload 计算，不含任何会话标识
  payload TEXT NOT NULL           -- 紧凑串：\x1E 分隔条目，每条目 version\x1F相对路径，按路径排序
);
