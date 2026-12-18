/**
 * `vfs-unified-path-v1` 的 DDL 常量（重建表 / 索引 / 触发器 / 杂项 DROP）。
 *
 * **DDL 不进 mapper xml**（bootstrap-probe.mapper.xml 头注的平台豁免：CREATE/DROP/
 * ALTER 语句通道与 schema.generated / schema-migrations-table 同款），但执行一律经
 * `TdbcTemplate` 实例的 `execute`（模板层负责语句解析与无参下发，迁移体内不裸拿连接调 execute）。
 * 常量名走 `*_SQL` 后缀契约：多行 SQL 文本按关键字引导换行是合法排版（nm-code-style
 * R5 豁免通道，CREATE 不在其内容关键字清单里，靠名字豁免）。
 *
 * 触发器语句与 canonical `vfs-revision.sql` / `vfs-content-blob.sql` 逐字同源（blob
 * 触发器按新表名重建，INSERT +1、DELETE/UPDATE 转移 −1 并带 `vfs_entry.content_hash`
 * 守卫）；新表 DDL 与 §3.1 / §3.2 的 canonical 形态逐字一致。
 *
 * @module bootstrap/schema-migrations/vfs-unified-path-v1/migration-ddl
 */

/** 步骤 2：rev_map 临时表（迁移收尾 DROP）。 */
export const CREATE_REV_MAP_TABLE_SQL = `CREATE TABLE vfs_unified_rev_map (
  entry_id INTEGER NOT NULL,
  old_version INTEGER NOT NULL,
  new_version INTEGER NOT NULL,
  path TEXT NOT NULL,
  PRIMARY KEY (entry_id, old_version)
) WITHOUT ROWID`;

export const DROP_REV_MAP_TABLE_SQL = "DROP TABLE IF EXISTS vfs_unified_rev_map";

/** 步骤 3：新形态 vfs_revision（全局 version PK + path + source；旧表 blob 触发器随 DROP 消失）。 */
export const CREATE_REVISION_NEW_TABLE_SQL = `CREATE TABLE vfs_revision_new (
  version INTEGER PRIMARY KEY,
  path TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active','deleted')),
  mtime_ms INTEGER NOT NULL,
  content_hash TEXT,
  source TEXT NOT NULL,
  CHECK (NOT (status = 'active' AND content_hash IS NULL))
) WITHOUT ROWID`;

export const DROP_OLD_REVISION_TABLE_SQL = "DROP TABLE vfs_revision";
export const RENAME_REVISION_NEW_TABLE_SQL = "ALTER TABLE vfs_revision_new RENAME TO vfs_revision";
/** idx_vfs_revision_path 按 §3.1 落点契约由迁移体在重建后立即创建（覆盖老库）。 */
export const CREATE_REVISION_PATH_INDEX_SQL = "CREATE INDEX idx_vfs_revision_path ON vfs_revision(path, version)";

/** 步骤 4：新形态 vfs_entry（path UNIQUE + parent_path 派生口径）。 */
export const CREATE_ENTRY_NEW_TABLE_SQL = `CREATE TABLE vfs_entry_new (
  entry_id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL UNIQUE,
  parent_path TEXT NOT NULL DEFAULT '',
  entry_kind TEXT NOT NULL DEFAULT 'file' CHECK (entry_kind IN ('file','directory')),
  content_hash TEXT,
  head_version INTEGER NOT NULL DEFAULT 0,
  mtime_ms INTEGER NOT NULL,
  rule_json TEXT NULL
)`;

export const DROP_OLD_ENTRY_TABLE_SQL = "DROP TABLE vfs_entry";
export const RENAME_ENTRY_NEW_TABLE_SQL = "ALTER TABLE vfs_entry_new RENAME TO vfs_entry";
/** idx_vfs_entry_parent / idx_vfs_entry_content_hash 同按 §3.1 落点契约（后者是 blob
 * 触发器守卫子查询的部分索引，v19 语义，随旧表 DROP 消失故同批重建）。 */
export const CREATE_ENTRY_PARENT_INDEX_SQL = "CREATE INDEX idx_vfs_entry_parent ON vfs_entry(parent_path)";
export const CREATE_ENTRY_CONTENT_HASH_INDEX_SQL = "CREATE INDEX idx_vfs_entry_content_hash ON vfs_entry(content_hash) WHERE content_hash IS NOT NULL";

/** 步骤 4 尾：三个 blob 触发器按新表名重建（S-2 时序契约②：两表改名都完成之后、
 * 后续统一写入口之前——搬行期间新表上不得存在触发器，否则 blob ref_count 翻倍；
 * RENAME 会重新解析全部触发器体，触发器先行会让「删旧表改名」瞬间以
 * `no such table: main.vfs_entry` 失败）。语句与 canonical vfs-revision.sql 同源。 */
export const CREATE_BLOB_INSERT_TRIGGER_SQL = `CREATE TRIGGER IF NOT EXISTS trg_revision_insert_inc_blob_ref
AFTER INSERT ON vfs_revision
WHEN NEW.content_hash IS NOT NULL
BEGIN
  UPDATE vfs_content_blob SET ref_count = ref_count + 1
  WHERE content_hash = NEW.content_hash;
END`;

export const CREATE_BLOB_DELETE_TRIGGER_SQL = `CREATE TRIGGER IF NOT EXISTS trg_revision_delete_dec_blob_ref_v2
AFTER DELETE ON vfs_revision
WHEN OLD.content_hash IS NOT NULL
BEGIN
  UPDATE vfs_content_blob
  SET ref_count = ref_count - 1
  WHERE content_hash = OLD.content_hash;
  DELETE FROM vfs_content_blob
  WHERE content_hash = OLD.content_hash AND ref_count <= 0
    AND NOT EXISTS (SELECT 1 FROM vfs_entry WHERE content_hash = OLD.content_hash);
END`;

export const CREATE_BLOB_UPDATE_TRIGGER_SQL = `CREATE TRIGGER IF NOT EXISTS trg_revision_update_transfer_blob_ref_v2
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
END`;

/** 步骤 5：新形态检查点锚点表（旧表无 record_hash 列，canonical 对老库是 no-op）。 */
export const CREATE_CHECKPOINT_NEW_TABLE_SQL = `CREATE TABLE message_checkpoint_new (
  session_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL,
  record_hash TEXT NOT NULL,
  PRIMARY KEY (session_id, message_id)
) WITHOUT ROWID`;

export const DROP_OLD_CHECKPOINT_TABLE_SQL = "DROP TABLE message_checkpoint";
export const RENAME_CHECKPOINT_NEW_TABLE_SQL = "ALTER TABLE message_checkpoint_new RENAME TO message_checkpoint";
export const DROP_POINTER_TABLE_SQL = "DROP TABLE message_checkpoint_file";

/** 步骤 6：新形态规则两表（dir_path / path 主键；冗余 scope 索引随表重建消失）。 */
export const CREATE_DIR_RULE_NEW_TABLE_SQL = `CREATE TABLE workplace_dir_rule_new (
  dir_path TEXT PRIMARY KEY,
  rule_enabled INTEGER NOT NULL DEFAULT 1 CHECK (rule_enabled IN (0, 1)),
  sort_field TEXT NOT NULL DEFAULT 'name' CHECK (sort_field IN ('name', 'created', 'updated', 'smart')),
  sort_order TEXT NOT NULL DEFAULT 'asc' CHECK (sort_order IN ('asc', 'desc')),
  head_count INTEGER NOT NULL DEFAULT 0 CHECK (head_count >= 0),
  tail_count INTEGER NOT NULL DEFAULT 1000 CHECK (tail_count >= 0),
  fill_policy TEXT NOT NULL DEFAULT 'header' CHECK (fill_policy IN ('hidden', 'filename', 'header', 'full'))
)`;

export const CREATE_FILE_RULE_NEW_TABLE_SQL = `CREATE TABLE workplace_file_rule_new (
  path TEXT PRIMARY KEY,
  inclusion_mode TEXT NOT NULL DEFAULT 'auto' CHECK (inclusion_mode IN ('auto', 'show', 'hide'))
)`;

export const DROP_OLD_DIR_RULE_TABLE_SQL = "DROP TABLE workplace_dir_rule";
export const RENAME_DIR_RULE_NEW_TABLE_SQL = "ALTER TABLE workplace_dir_rule_new RENAME TO workplace_dir_rule";
export const DROP_OLD_FILE_RULE_TABLE_SQL = "DROP TABLE workplace_file_rule";
export const RENAME_FILE_RULE_NEW_TABLE_SQL = "ALTER TABLE workplace_file_rule_new RENAME TO workplace_file_rule";

/** 步骤 11：skill_disabled_rule 不重建，冗余索引必须显式 DROP（workplace 两表的冗余
 * 索引随步骤 6 重建消失而这一条不会），否则 §6.2 步骤 8 的核验必失败。 */
export const DROP_SKILL_DISABLED_SCOPE_INDEX_SQL = "DROP INDEX IF EXISTS idx_skill_disabled_scope";

/** 步骤 8 尾：agent_definition 表退役（pack 两表在步骤 9 DROP，均带 IF EXISTS 兜底——
 * 老库 pack 表由历史版本建出、新装库走 no-op 自检不会进到本步）。 */
export const DROP_AGENT_DEFINITION_TABLE_SQL = "DROP TABLE IF EXISTS agent_definition";
export const DROP_PACK_MEMBER_TABLE_SQL = "DROP TABLE IF EXISTS vfs_content_pack_member";
export const DROP_PACK_TABLE_SQL = "DROP TABLE IF EXISTS vfs_content_pack";
