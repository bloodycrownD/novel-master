-- vfs_revision schema（统一路径与全局发号形态；WITHOUT ROWID）。
-- version 是全局递增主键（写入时 SELECT MAX(version)+1，全库单连接 + AsyncMutex 串行化写），
-- 版本行直接记路径（与 vfs_entry 同一坐标系、含 /workplace 段）；per-entry 发号器与
-- (entry_id, version) 复合主键随统一路径重做退役。ref_count 列与手工 ±1 账本一并删除，
-- 版本是否仍被引用由清理任务现算（当前版本 ∨ 被存活检查点锚点 record 引用）。
--
-- idx_vfs_revision_path（path, version）与 idx_vfs_entry_content_hash 不进 canonical DDL，
-- 落点契约见 vfs.sql 头注释（迁移体重建表后建 + bootstrap align 后收口点幂等建）。
-- 存量五域库由 vfs-unified-path-v1 迁移体重建本表搬行；三个 blob 触发器是
-- vfs_content_blob 回收的唯一机制，保留同名语义（重建表后按新表名重建）。

CREATE TABLE IF NOT EXISTS vfs_revision (
  version INTEGER PRIMARY KEY,            -- 全局递增，全库唯一
  path TEXT NOT NULL,                     -- 版本行直接记路径；与 vfs_entry 同一坐标系（含 /workplace 段）
  status TEXT NOT NULL CHECK (status IN ('active','deleted')),
  mtime_ms INTEGER NOT NULL,
  content_hash TEXT,                      -- deleted 墓碑为 NULL
  source TEXT NOT NULL,                   -- 来源贯通：agent | user | import | rename | rollback | restore | system
  CHECK (NOT (status = 'active' AND content_hash IS NULL))
) WITHOUT ROWID;

CREATE TRIGGER IF NOT EXISTS trg_revision_insert_inc_blob_ref
AFTER INSERT ON vfs_revision
WHEN NEW.content_hash IS NOT NULL
BEGIN
  UPDATE vfs_content_blob SET ref_count = ref_count + 1
  WHERE content_hash = NEW.content_hash;
END;

DROP TRIGGER IF EXISTS trg_revision_delete_dec_blob_ref;

DROP TRIGGER IF EXISTS trg_revision_update_transfer_blob_ref;

DROP TRIGGER IF EXISTS trg_revision_delete_dec_blob_ref_v2;

DROP TRIGGER IF EXISTS trg_revision_update_transfer_blob_ref_v2;

-- IF NOT EXISTS 必须保留：v19 起存量库已带 _v2 触发器，本次 bump 的慢路径会重跑本 DDL，
-- 无守卫的 CREATE TRIGGER 会以「already exists」炸掉整个 bootstrap 事务。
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
