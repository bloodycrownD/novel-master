-- vfs_revision schema（文件版本表）
--
-- 一行 = 某逻辑路径的一次版本记录。主键 (path, version)：version 新写入为 UUID 字符串，
-- 存量老行保留原全局整数（列不限定类型，SQLite 亲和性不转值）；同一版本号可在不同路径下重复，
-- 因此会话分叉 / 复制版本行时可直接沿用原版本号，消息快照无需换号重算哈希。
-- 表去掉 WITHOUT ROWID：用隐式 rowid 当创建序（版本历史排序、reset 按序删行都靠它，不靠版本号比大小）。
-- 三条服务索引（含 idx_vfs_revision_path(path, version)）仍不进 canonical DDL：
-- 落点契约见 vfs.sql 头注释（迁移体重建表后建 + bootstrap align 后收口点幂等建）。
-- 三个 blob 引用计数触发器保留在 canonical DDL（CREATE TRIGGER IF NOT EXISTS），
-- DROP TRIGGER IF EXISTS 只为兼容旧名残留（v1 命名 → v2 命名）并保证 canonical 脚本幂等。
-- 外键与业务校验留在应用层：SQLite 外键默认关闭，且软删/迁移需要可控顺序。

CREATE TABLE IF NOT EXISTS vfs_revision (
  version NOT NULL,                            -- 版本号（UUID 新号；老行保留原整数；不限定类型）
  path TEXT NOT NULL,                          -- 逻辑路径（与 vfs_entry.path 对齐；不设外键）
  status TEXT NOT NULL CHECK (status IN ('active', 'deleted')),
  mtime_ms INTEGER NOT NULL,                   -- 版本创建时间（epoch ms）
  content_hash TEXT,                           -- 文件内容 hash；deleted 行为 NULL
  source TEXT NOT NULL,                        -- 版本来源：user / agent
  PRIMARY KEY (path, version),
  CHECK (NOT (status = 'active' AND content_hash IS NULL))
);

-- blob 引用计数触发器（v2：atomic decrement+cleanup，delete / update 共享清理语义）。
-- 先清旧名（v1）与旧 _v2 残影再建，保证慢路径重跑 canonical DDL 时定义始终最新且幂等。
DROP TRIGGER IF EXISTS trg_revision_insert_inc_blob_ref;
DROP TRIGGER IF EXISTS trg_revision_delete_dec_blob_ref;
DROP TRIGGER IF EXISTS trg_revision_update_transfer_blob_ref;
DROP TRIGGER IF EXISTS trg_revision_delete_dec_blob_ref_v2;
DROP TRIGGER IF EXISTS trg_revision_update_transfer_blob_ref_v2;

CREATE TRIGGER IF NOT EXISTS trg_revision_insert_inc_blob_ref
AFTER INSERT ON vfs_revision
WHEN NEW.content_hash IS NOT NULL
BEGIN
  UPDATE vfs_content_blob SET ref_count = ref_count + 1 WHERE content_hash = NEW.content_hash;
END;

CREATE TRIGGER IF NOT EXISTS trg_revision_delete_dec_blob_ref_v2
AFTER DELETE ON vfs_revision
WHEN OLD.content_hash IS NOT NULL
BEGIN
  UPDATE vfs_content_blob
  SET ref_count = ref_count - 1
  WHERE content_hash = OLD.content_hash;
  DELETE FROM vfs_content_blob
  WHERE content_hash = OLD.content_hash AND ref_count <= 0
    AND NOT EXISTS (SELECT 1 FROM vfs_entry WHERE content_hash = OLD.content_hash);
END;

CREATE TRIGGER IF NOT EXISTS trg_revision_update_transfer_blob_ref_v2
AFTER UPDATE OF content_hash ON vfs_revision
WHEN OLD.content_hash IS NOT NEW.content_hash
BEGIN
  UPDATE vfs_content_blob SET ref_count = ref_count - 1
  WHERE content_hash = OLD.content_hash AND OLD.content_hash IS NOT NULL;
  DELETE FROM vfs_content_blob
  WHERE content_hash = OLD.content_hash AND ref_count <= 0 AND OLD.content_hash IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM vfs_entry WHERE content_hash = OLD.content_hash);
  UPDATE vfs_content_blob SET ref_count = ref_count + 1
  WHERE content_hash = NEW.content_hash AND NEW.content_hash IS NOT NULL;
END;
