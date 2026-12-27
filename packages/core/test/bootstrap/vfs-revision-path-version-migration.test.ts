import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TdbcOpen } from "@novel-master/core/common";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import { VfsRevisionPathVersionV1 } from "../../src/internal/bootstrap/schema-migrations/vfs-revision-path-version-v1.js";
import { SCHEMA_MIGRATIONS } from "../../src/internal/bootstrap/schema-migrations/index.js";
import {
    VFS_CONTENT_BLOB_SCHEMA_STATEMENTS,
    VFS_REVISION_SCHEMA_STATEMENTS,
    VFS_SCHEMA_STATEMENTS,
} from "../../src/internal/generated/schema/schema.generated.js";

async function openMemoryConn(): Promise<TdbcConnection> {
    BetterSqlite3Register.register();
    return TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
}

/** 老库形态（vfs-unified-path-v1 产出的新表形状：version 单主键 WITHOUT ROWID、head_version 整数 0 哨兵）。 */
async function execLegacyPathVersionShape(conn: TdbcConnection): Promise<void> {
    await conn.execute(`
    CREATE TABLE vfs_content_blob (
      content_hash TEXT NOT NULL PRIMARY KEY,
      encoding TEXT NOT NULL CHECK (encoding IN ('zlib', 'zlib-b64')),
      bytes BLOB NOT NULL,
      byte_len INTEGER NOT NULL,
      ref_count INTEGER NOT NULL DEFAULT 0 CHECK (ref_count >= 0)
    ) WITHOUT ROWID
  `);
    await conn.execute(`
    CREATE TABLE vfs_entry (
      entry_id INTEGER PRIMARY KEY AUTOINCREMENT,
      path TEXT NOT NULL UNIQUE,
      parent_path TEXT NOT NULL DEFAULT '',
      entry_kind TEXT NOT NULL DEFAULT 'file' CHECK (entry_kind IN ('file', 'directory')),
      content_hash TEXT,
      head_version INTEGER NOT NULL DEFAULT 0,
      mtime_ms INTEGER NOT NULL,
      rule_json TEXT NULL
    )
  `);
    await conn.execute(`
    CREATE TABLE vfs_revision (
      version INTEGER PRIMARY KEY,
      path TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('active','deleted')),
      mtime_ms INTEGER NOT NULL,
      content_hash TEXT,
      source TEXT NOT NULL,
      CHECK (NOT (status = 'active' AND content_hash IS NULL))
    ) WITHOUT ROWID
  `);
    await conn.execute("CREATE INDEX idx_vfs_revision_path ON vfs_revision(path, version)");
    await conn.execute("CREATE INDEX idx_vfs_entry_parent ON vfs_entry(parent_path)");
    await conn.execute("CREATE INDEX idx_vfs_entry_content_hash ON vfs_entry(content_hash) WHERE content_hash IS NOT NULL");
    await conn.execute(`
    CREATE TRIGGER trg_revision_insert_inc_blob_ref
    AFTER INSERT ON vfs_revision
    WHEN NEW.content_hash IS NOT NULL
    BEGIN
      UPDATE vfs_content_blob SET ref_count = ref_count + 1 WHERE content_hash = NEW.content_hash;
    END
  `);
    await conn.execute(`
    CREATE TRIGGER trg_revision_delete_dec_blob_ref_v2
    AFTER DELETE ON vfs_revision
    WHEN OLD.content_hash IS NOT NULL
    BEGIN
      UPDATE vfs_content_blob SET ref_count = ref_count - 1 WHERE content_hash = OLD.content_hash;
      DELETE FROM vfs_content_blob
      WHERE content_hash = OLD.content_hash AND ref_count <= 0
        AND NOT EXISTS (SELECT 1 FROM vfs_entry WHERE content_hash = OLD.content_hash);
    END
  `);
    await conn.execute(`
    CREATE TRIGGER trg_revision_update_transfer_blob_ref_v2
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
    END
  `);
}

/** 新装库 canonical DDL 的 VFS 表与触发器。 */
async function execCanonicalVfsShape(conn: TdbcConnection): Promise<void> {
    for (const statement of [...VFS_SCHEMA_STATEMENTS, ...VFS_REVISION_SCHEMA_STATEMENTS, ...VFS_CONTENT_BLOB_SCHEMA_STATEMENTS]) {
        await conn.execute(statement);
    }
}

async function pkColumns(conn: TdbcConnection, table: string): Promise<string[]> {
    const columns = await conn.query<{ name: string; pk: number }>(`PRAGMA table_info('${table}')`);
    return columns
        .filter((column) => Number(column.pk) > 0)
        .sort((left, right) => Number(left.pk) - Number(right.pk))
        .map((column) => String(column.name));
}

async function seedOldRows(conn: TdbcConnection): Promise<void> {
    for (const hash of ["h1", "h2", "h3", "h4", "h5"]) {
        await conn.execute(
            "INSERT INTO vfs_content_blob (content_hash, encoding, bytes, byte_len, ref_count) VALUES (?, 'zlib', x'00', 1, 0)",
            [hash],
        );
    }
    await conn.execute(
        "INSERT INTO vfs_entry (entry_id, path, parent_path, entry_kind, content_hash, head_version, mtime_ms, rule_json) VALUES (1, '/workplace', '', 'directory', NULL, 0, 1, NULL)",
    );
    await conn.execute(
        "INSERT INTO vfs_entry (entry_id, path, parent_path, entry_kind, content_hash, head_version, mtime_ms, rule_json) VALUES (2, '/workplace/a.md', '/workplace', 'file', 'h2', 2, 10, '{\"k\":1}')",
    );
    await conn.execute(
        "INSERT INTO vfs_entry (entry_id, path, parent_path, entry_kind, content_hash, head_version, mtime_ms, rule_json) VALUES (3, '/workplace/b.md', '/workplace', 'file', NULL, 0, 20, NULL)",
    );
    await conn.execute(
        "INSERT INTO vfs_entry (entry_id, path, parent_path, entry_kind, content_hash, head_version, mtime_ms, rule_json) VALUES (4, '/workplace/c.md', '/workplace', 'file', NULL, 1, 30, NULL)",
    );
    await conn.execute(
        "INSERT INTO vfs_revision (version, path, status, mtime_ms, content_hash, source) VALUES (1, '/workplace/a.md', 'active', 100, 'h1', 'user')",
    );
    await conn.execute(
        "INSERT INTO vfs_revision (version, path, status, mtime_ms, content_hash, source) VALUES (2, '/workplace/a.md', 'active', 200, 'h2', 'agent')",
    );
    await conn.execute(
        "INSERT INTO vfs_revision (version, path, status, mtime_ms, content_hash, source) VALUES (3, '/workplace/b.md', 'active', 300, 'h3', 'user')",
    );
    await conn.execute(
        "INSERT INTO vfs_revision (version, path, status, mtime_ms, content_hash, source) VALUES (4, '/workplace/b.md', 'deleted', 400, NULL, 'user')",
    );
}

describe("vfs-revision-path-version-v1 迁移", () => {
    it("注册在 vfs-unified-path-v1 之后", () => {
        const unifiedIndex = SCHEMA_MIGRATIONS.findIndex((migration) => migration.id === "vfs-unified-path-v1");
        const index = SCHEMA_MIGRATIONS.findIndex((migration) => migration.id === "vfs-revision-path-version-v1");
        assert.ok(unifiedIndex >= 0, "vfs-unified-path-v1 已注册");
        assert.ok(index > unifiedIndex, "vfs-revision-path-version-v1 必须排在 vfs-unified-path-v1 之后");
    });

    it("旧形态升级：数据原样保留、版本号不变、head_version 0→NULL、复合主键与触发器生效，重跑 no-op", async () => {
        const conn = await openMemoryConn();
        try {
            await execLegacyPathVersionShape(conn);
            await seedOldRows(conn);
            const beforeRevisions = await conn.query(
                "SELECT typeof(version) AS version_type, version, path, status, mtime_ms, content_hash, source FROM vfs_revision ORDER BY path, version",
            );
            const beforeEntryBasics = await conn.query(
                "SELECT entry_id, path, parent_path, entry_kind, content_hash, mtime_ms, rule_json, head_version FROM vfs_entry ORDER BY entry_id",
            );

            await VfsRevisionPathVersionV1.up(conn);

            // 版本行逐列原样：版本号仍为原整数、一个不改，content_hash/status 等一致。
            const afterRevisions = await conn.query(
                "SELECT typeof(version) AS version_type, version, path, status, mtime_ms, content_hash, source FROM vfs_revision ORDER BY path, version",
            );
            assert.deepEqual(afterRevisions, beforeRevisions, "vfs_revision 行内容原样搬入（版本号保持原整数）");
            const versionTypes = afterRevisions.map((row) => String(row.version_type));
            assert.deepEqual(versionTypes, ["integer", "integer", "integer", "integer"], "老版本号存储类型仍是 integer，未被改写成文本");

            // 创建序（rowid）接续旧全局递增号顺序。
            const seqVersions = (await conn.query<{ version: number }>("SELECT version FROM vfs_revision ORDER BY rowid")).map((row) => Number(row.version));
            assert.deepEqual(seqVersions, [1, 2, 3, 4], "旧全局递增顺序落成新表 rowid 创建序");

            // 条目行：其他列不变，head_version 仅 0 → NULL，非 0 保原值与整数类型。
            const afterEntries = await conn.query<{
                entry_id: number;
                path: string;
                parent_path: string;
                entry_kind: string;
                content_hash: string | null;
                mtime_ms: number;
                rule_json: string | null;
                head_version: number | string | null;
                head_type: string;
            }>(
                "SELECT entry_id, path, parent_path, entry_kind, content_hash, mtime_ms, rule_json, head_version, typeof(head_version) AS head_type FROM vfs_entry ORDER BY entry_id",
            );
            assert.equal(afterEntries.length, beforeEntryBasics.length);
            for (let index = 0; index < afterEntries.length; index += 1) {
                const before = beforeEntryBasics[index]!;
                const after = afterEntries[index]!;
                assert.equal(Number(after.entry_id), Number(before.entry_id));
                assert.equal(String(after.path), String(before.path));
                assert.equal(String(after.parent_path), String(before.parent_path));
                assert.equal(String(after.entry_kind), String(before.entry_kind));
                assert.equal(after.content_hash, before.content_hash);
                assert.equal(Number(after.mtime_ms), Number(before.mtime_ms));
                assert.equal(after.rule_json, before.rule_json);
                if (Number(before.head_version) === 0) {
                    assert.equal(after.head_version, null, `0 的 head_version 应换成 NULL：${String(before.path)}`);
                    assert.equal(String(after.head_type), "null");
                } else {
                    assert.equal(Number(after.head_version), Number(before.head_version));
                    assert.equal(String(after.head_type), "integer");
                }
            }

            // 主键变成 (path, version)；去掉 WITHOUT ROWID。
            assert.deepEqual(await pkColumns(conn, "vfs_revision"), ["path", "version"], "vfs_revision 复合主键 (path, version)");
            const revisionSql = String((await conn.query<{ sql: string }>("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'vfs_revision'"))[0]!.sql);
            assert.equal(/WITHOUT\s+ROWID/i.test(revisionSql), false, "新表不能是 WITHOUT ROWID（需要 rowid 做创建序）");
            const entryCols = await conn.query<{ name: string; type: string; notnull: number }>("PRAGMA table_info('vfs_entry')");
            const headCol = entryCols.find((column) => String(column.name) === "head_version");
            assert.ok(headCol != null);
            assert.equal(String(headCol.type ?? ""), "", "head_version 列不再限定类型");
            assert.equal(Number(headCol.notnull), 0, "head_version 列放开为可空");

            // 不同路径可以存在相同版本号（新写入 UUID 字符串与老整数复用均可）。
            await conn.execute(
                "INSERT INTO vfs_revision (version, path, status, mtime_ms, content_hash, source) VALUES (1, '/workplace/dup.md', 'active', 500, 'h4', 'user')",
            );
            await conn.execute(
                "INSERT INTO vfs_revision (version, path, status, mtime_ms, content_hash, source) VALUES (1, '/workplace/dup2.md', 'deleted', 501, NULL, 'user')",
            );
            await conn.execute(
                "INSERT INTO vfs_revision (version, path, status, mtime_ms, content_hash, source) VALUES ('same-uuid', '/workplace/dup-uuid-1.md', 'deleted', 502, NULL, 'user')",
            );
            await conn.execute(
                "INSERT INTO vfs_revision (version, path, status, mtime_ms, content_hash, source) VALUES ('same-uuid', '/workplace/dup-uuid-2.md', 'deleted', 503, NULL, 'user')",
            );

            // 三个 blob 引用计数触发器仍在；insert / delete / update 的引用计数增减正常。
            const triggerNames = (await conn.query<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'vfs_revision' ORDER BY name")).map((row) => String(row.name));
            assert.deepEqual(triggerNames, [
                "trg_revision_delete_dec_blob_ref_v2",
                "trg_revision_insert_inc_blob_ref",
                "trg_revision_update_transfer_blob_ref_v2",
            ]);
            const refCount = async (hash: string): Promise<number | null> => {
                const rows = await conn.query<{ ref_count: number }>("SELECT ref_count FROM vfs_content_blob WHERE content_hash = ?", [hash]);
                return rows.length === 0 ? null : Number(rows[0]!.ref_count);
            };
            assert.equal(await refCount("h4"), 1, "INSERT 触发器把新增引用的 blob ref_count +1");
            await conn.execute("DELETE FROM vfs_revision WHERE path = '/workplace/dup.md' AND CAST(version AS TEXT) = '1'");
            assert.equal(await refCount("h4"), null, "DELETE 触发器把 ref_count 归零且无 entry 引用时删除 blob");
            // 更新 content_hash：h5 引用归零删除，h1 引用 +1（h1 原被 /workplace/a.md@1 引用）。
            await conn.execute(
                "INSERT INTO vfs_revision (version, path, status, mtime_ms, content_hash, source) VALUES (10, '/workplace/transfer.md', 'active', 504, 'h5', 'user')",
            );
            assert.equal(await refCount("h5"), 1);
            assert.equal(await refCount("h1"), 1, "h1 原有一处引用");
            await conn.execute("UPDATE vfs_revision SET content_hash = 'h1' WHERE path = '/workplace/transfer.md' AND CAST(version AS TEXT) = '10'");
            assert.equal(await refCount("h5"), null, "UPDATE 触发器回收旧 hash 的 blob");
            assert.equal(await refCount("h1"), 2, "UPDATE 触发器给新 hash 的 blob ref_count +1");

            // 新形态上重跑迁移：空操作（表结构与数据不变）。
            const schemaBefore = await conn.query("SELECT type, name, sql FROM sqlite_master WHERE name LIKE 'vfs_%' OR name LIKE 'trg_revision%' ORDER BY type, name");
            const rowsBefore = await conn.query("SELECT version, path, status, mtime_ms, content_hash, source, rowid AS seq FROM vfs_revision ORDER BY rowid");
            await VfsRevisionPathVersionV1.up(conn);
            assert.deepEqual(
                await conn.query("SELECT type, name, sql FROM sqlite_master WHERE name LIKE 'vfs_%' OR name LIKE 'trg_revision%' ORDER BY type, name"),
                schemaBefore,
                "已新形态库重跑迁移应跳过重建（schema 原文不变）",
            );
            assert.deepEqual(
                await conn.query("SELECT version, path, status, mtime_ms, content_hash, source, rowid AS seq FROM vfs_revision ORDER BY rowid"),
                rowsBefore,
                "已新形态库重跑迁移不改行数据 / 创建序",
            );
        } finally {
            await conn.close();
        }
    });

    it("canonical 新形态空库：迁移 up 是空操作", async () => {
        const conn = await openMemoryConn();
        try {
            await execCanonicalVfsShape(conn);
            await conn.execute(
                "INSERT INTO vfs_entry (path, parent_path, entry_kind, content_hash, head_version, mtime_ms) VALUES ('/workplace/a.md', '/workplace', 'file', 'h1', 'uuid-a', 1)",
            );
            await conn.execute(
                "INSERT INTO vfs_content_blob (content_hash, encoding, bytes, byte_len, ref_count) VALUES ('h1', 'zlib', x'00', 1, 0)",
            );
            await conn.execute(
                "INSERT INTO vfs_revision (version, path, status, mtime_ms, content_hash, source) VALUES ('uuid-a', '/workplace/a.md', 'active', 1, 'h1', 'user')",
            );
            const schemaBefore = await conn.query("SELECT type, name, sql FROM sqlite_master WHERE name LIKE 'vfs_%' OR name LIKE 'trg_revision%' ORDER BY type, name");
            const rowsBefore = await conn.query("SELECT version, path, status, mtime_ms, content_hash, source, rowid AS seq FROM vfs_revision ORDER BY rowid");
            await VfsRevisionPathVersionV1.up(conn);
            assert.deepEqual(
                await conn.query("SELECT type, name, sql FROM sqlite_master WHERE name LIKE 'vfs_%' OR name LIKE 'trg_revision%' ORDER BY type, name"),
                schemaBefore,
                "canonical 新形态库不应被重建",
            );
            assert.deepEqual(
                await conn.query("SELECT version, path, status, mtime_ms, content_hash, source, rowid AS seq FROM vfs_revision ORDER BY rowid"),
                rowsBefore,
            );
            const triggerNames = (await conn.query<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'vfs_revision' ORDER BY name")).map((row) => String(row.name));
            assert.deepEqual(triggerNames, [
                "trg_revision_delete_dec_blob_ref_v2",
                "trg_revision_insert_inc_blob_ref",
                "trg_revision_update_transfer_blob_ref_v2",
            ]);
        } finally {
            await conn.close();
        }
    });
});
