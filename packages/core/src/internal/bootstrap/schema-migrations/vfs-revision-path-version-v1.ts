/**
 * `vfs-revision-path-version-v1`：版本表主键从全局 `version` 改为 `(path, version)`，
 * 版本号列不再限定整数；`vfs_entry.head_version` 放开成可空无类型列，存量 0 改成 NULL。
 *
 * 老库（vfs-unified-path-v1 迁移后的形态）经本迁移重建两表：
 * - `vfs_revision`：新建 `(path, version)` 复合主键表（无 WITHOUT ROWID，用 rowid 当创建序），
 *   原样搬行（版本号一个都不改，旧行保留整数；旧全局递增顺序按 ORDER BY version 落成新 rowid 顺序），
 *   删除旧表改名，重建索引与三个 blob 引用计数触发器；
 * - `vfs_entry`：重建表把 head_version 变成可空无类型列，搬行时仅把存量 0 改成 NULL，其余原样；
 *   重建两张服务索引与触发器。
 * 新装库 canonical DDL 已是新形态：探测到 `(path, version)` 复合主键且 head_version 可空无类型时
 * 直接 no-op（重跑幂等）。全部 SQL 经 TdbcTemplate（搬行走迁移 mapper），单事务、失败整体回滚。
 *
 * @module bootstrap/schema-migrations/vfs-revision-path-version-v1
 */

import type { SqlValue, TdbcConnection } from "@/api/driver/tdbc.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { BootstrapProbeSql } from "@/internal/generated/migration/bootstrap_probe.mapper.generated.js";
import { VfsRevisionPathVersionV1Sql } from "@/internal/generated/migration/vfs_revision_path_version_v1.mapper.generated.js";
import type { SchemaMigration } from "./schema-migration.js";

const log = LogFactory.create("bootstrap.migration.vfs-revision-path-version-v1");

const DROP_REVISION_NEW_TABLE_SQL = "DROP TABLE IF EXISTS vfs_revision_new";
const CREATE_REVISION_NEW_TABLE_SQL = `CREATE TABLE vfs_revision_new (
  version NOT NULL,
  path TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'deleted')),
  mtime_ms INTEGER NOT NULL,
  content_hash TEXT,
  source TEXT NOT NULL,
  PRIMARY KEY (path, version),
  CHECK (NOT (status = 'active' AND content_hash IS NULL))
)`;
const DROP_OLD_REVISION_TABLE_SQL = "DROP TABLE vfs_revision";
const RENAME_REVISION_NEW_TABLE_SQL = "ALTER TABLE vfs_revision_new RENAME TO vfs_revision";
const CREATE_REVISION_PATH_INDEX_SQL = "CREATE INDEX IF NOT EXISTS idx_vfs_revision_path ON vfs_revision(path, version)";

const DROP_ENTRY_NEW_TABLE_SQL = "DROP TABLE IF EXISTS vfs_entry_new";
const CREATE_ENTRY_NEW_TABLE_SQL = `CREATE TABLE vfs_entry_new (
  entry_id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL UNIQUE,
  parent_path TEXT NOT NULL DEFAULT '',
  entry_kind TEXT NOT NULL DEFAULT 'file' CHECK (entry_kind IN ('file', 'directory')),
  content_hash TEXT,
  head_version,
  mtime_ms INTEGER NOT NULL,
  rule_json TEXT NULL
)`;
const DROP_OLD_ENTRY_TABLE_SQL = "DROP TABLE vfs_entry";
const RENAME_ENTRY_NEW_TABLE_SQL = "ALTER TABLE vfs_entry_new RENAME TO vfs_entry";
const CREATE_ENTRY_PARENT_INDEX_SQL = "CREATE INDEX IF NOT EXISTS idx_vfs_entry_parent ON vfs_entry(parent_path)";
const CREATE_ENTRY_CONTENT_HASH_INDEX_SQL = "CREATE INDEX IF NOT EXISTS idx_vfs_entry_content_hash ON vfs_entry(content_hash) WHERE content_hash IS NOT NULL";

const DROP_TRIGGER_SQLS: readonly string[] = [
    "DROP TRIGGER IF EXISTS trg_revision_insert_inc_blob_ref",
    "DROP TRIGGER IF EXISTS trg_revision_delete_dec_blob_ref_v2",
    "DROP TRIGGER IF EXISTS trg_revision_delete_dec_blob_ref",
    "DROP TRIGGER IF EXISTS trg_revision_update_transfer_blob_ref_v2",
    "DROP TRIGGER IF EXISTS trg_revision_update_transfer_blob_ref",
];

const CREATE_TRIGGER_SQLS: readonly string[] = [
    `CREATE TRIGGER IF NOT EXISTS trg_revision_insert_inc_blob_ref
AFTER INSERT ON vfs_revision
WHEN NEW.content_hash IS NOT NULL
BEGIN
  UPDATE vfs_content_blob SET ref_count = ref_count + 1 WHERE content_hash = NEW.content_hash;
END`,
    `CREATE TRIGGER IF NOT EXISTS trg_revision_delete_dec_blob_ref_v2
AFTER DELETE ON vfs_revision
WHEN OLD.content_hash IS NOT NULL
BEGIN
  UPDATE vfs_content_blob
  SET ref_count = ref_count - 1
  WHERE content_hash = OLD.content_hash;
  DELETE FROM vfs_content_blob
  WHERE content_hash = OLD.content_hash AND ref_count <= 0
    AND NOT EXISTS (SELECT 1 FROM vfs_entry WHERE content_hash = OLD.content_hash);
END`,
    `CREATE TRIGGER IF NOT EXISTS trg_revision_update_transfer_blob_ref_v2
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
END`,
];

type TableColumnInfo = Record<string, SqlValue> & {
    readonly name: string;
    readonly type: string | null;
    readonly notnull: number;
    readonly pk: number;
};

export const VfsRevisionPathVersionV1: SchemaMigration = {
    id: "vfs-revision-path-version-v1",
    async up(tx: TdbcConnection): Promise<void> {
        const tdbcTemplate = new TdbcTemplate(tx);
        const revisionCols = await tdbcTemplate.query<TableColumnInfo>(BootstrapProbeSql.probeTableColumnInfo, { tableName: "vfs_revision" });
        const entryCols = await tdbcTemplate.query<TableColumnInfo>(BootstrapProbeSql.probeTableColumnInfo, { tableName: "vfs_entry" });
        if (revisionCols.length === 0 && entryCols.length === 0) {
            return;
        }
        const revisionPk = revisionCols
            .filter((column) => Number(column.pk) > 0)
            .sort((left, right) => Number(left.pk) - Number(right.pk))
            .map((column) => String(column.name));
        const revisionIsNew = revisionPk.length === 2 && revisionPk[0] === "path" && revisionPk[1] === "version";
        const headColumn = entryCols.find((column) => String(column.name) === "head_version");
        const entryIsNew = headColumn != null && String(headColumn.type ?? "") === "" && Number(headColumn.notnull) === 0;
        if (revisionIsNew && entryIsNew) {
            return;
        }

        // 重建期间两表都不得挂触发器：旧表搬行不触发引用计数变化；改名后再统一重建。
        for (const sql of DROP_TRIGGER_SQLS) {
            await tdbcTemplate.execute(sql, {});
        }

        if (!revisionIsNew) {
            await tdbcTemplate.execute(DROP_REVISION_NEW_TABLE_SQL, {});
            await tdbcTemplate.execute(CREATE_REVISION_NEW_TABLE_SQL, {});
            await tdbcTemplate.execute(VfsRevisionPathVersionV1Sql.copyRevisionRows, {});
            await tdbcTemplate.execute(DROP_OLD_REVISION_TABLE_SQL, {});
            await tdbcTemplate.execute(RENAME_REVISION_NEW_TABLE_SQL, {});
            await tdbcTemplate.execute(CREATE_REVISION_PATH_INDEX_SQL, {});
        }

        if (!entryIsNew) {
            await tdbcTemplate.execute(DROP_ENTRY_NEW_TABLE_SQL, {});
            await tdbcTemplate.execute(CREATE_ENTRY_NEW_TABLE_SQL, {});
            await tdbcTemplate.execute(VfsRevisionPathVersionV1Sql.copyEntryRows, {});
            await tdbcTemplate.execute(DROP_OLD_ENTRY_TABLE_SQL, {});
            await tdbcTemplate.execute(RENAME_ENTRY_NEW_TABLE_SQL, {});
            await tdbcTemplate.execute(CREATE_ENTRY_PARENT_INDEX_SQL, {});
            await tdbcTemplate.execute(CREATE_ENTRY_CONTENT_HASH_INDEX_SQL, {});
        }

        if (revisionIsNew) {
            await tdbcTemplate.execute(CREATE_REVISION_PATH_INDEX_SQL, {});
        }
        for (const sql of CREATE_TRIGGER_SQLS) {
            await tdbcTemplate.execute(sql, {});
        }
        log.info(`rebuilt vfs schema for path/version key (revision=${!revisionIsNew}, entry=${!entryIsNew})`);
    },
};
