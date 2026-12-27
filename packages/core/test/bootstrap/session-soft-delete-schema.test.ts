/**
 * chat_session 软删除列与已退役的异步复制三列：
 * - 新建库由 DDL 建出 deleted_at_ms，不含 copy_status / copy_source_session_id / copy_source_seq；
 * - 老库（无 deleted_at_ms、user_version 落后一代）bootstrap 后由列对齐补上 deleted_at_ms；
 * - chat-session-drop-copy-columns-v1 清掉 copying 占位及其关联数据，failed 行保留为普通会话，随后删三列。
 *
 * @module test/bootstrap/session-soft-delete-schema
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { NovelMasterBootstrap } from "@novel-master/core";
import { TdbcOpen } from "@novel-master/core/common";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import { SCHEMA_BOOT_VERSION } from "../../src/internal/bootstrap/novel-master-bootstrap.js";

const RETIRED_COPY_COLUMNS = ["copy_status", "copy_source_session_id", "copy_source_seq"] as const;
const MIGRATION_ID = "chat-session-drop-copy-columns-v1";

async function openInMemoryConnection(): Promise<TdbcConnection> {
    BetterSqlite3Register.register();
    return await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
}

async function columnType(conn: TdbcConnection, column: string): Promise<string | undefined> {
    const rows = await conn.query<{ name: string; type: string }>(`SELECT name, type FROM pragma_table_info('chat_session')`);
    return rows.find((row) => row.name === column)?.type;
}

async function rowCount(conn: TdbcConnection, table: string, where = "1 = 1"): Promise<number> {
    const rows = await conn.query<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`);
    return Number(rows[0]?.n ?? 0);
}

async function readUserVersion(conn: TdbcConnection): Promise<number> {
    const rows = await conn.query<{ user_version: number }>("PRAGMA user_version");
    return Number(rows[0]?.user_version ?? 0);
}

describe("chat_session 软删除列 / 复制状态列退役", () => {
    it("新建库 bootstrap 后有 deleted_at_ms、无复制三列，user_version 升到当前版本", async () => {
        const conn = await openInMemoryConnection();
        try {
            await NovelMasterBootstrap.init(conn);
            assert.equal(await columnType(conn, "deleted_at_ms"), "INTEGER");
            for (const column of RETIRED_COPY_COLUMNS) {
                assert.equal(await columnType(conn, column), undefined, `新库不应再有 ${column} 列`);
            }
            assert.equal(await readUserVersion(conn), SCHEMA_BOOT_VERSION);
        } finally {
            await conn.close();
        }
    });

    it("老库（无 deleted_at_ms、落后一代）bootstrap 后补上该列，存量行保持 NULL，复制三列不回流", async () => {
        const conn = await openInMemoryConnection();
        try {
            await NovelMasterBootstrap.init(conn);
            await conn.execute("INSERT INTO chat_session (id, project_id, created_at_ms, updated_at_ms) VALUES ('legacy', 'p-1', 1, 1)");
            await conn.execute("ALTER TABLE chat_session DROP COLUMN deleted_at_ms");
            await conn.execute(`PRAGMA user_version = ${SCHEMA_BOOT_VERSION - 1}`);
            assert.equal(await columnType(conn, "deleted_at_ms"), undefined, "前置：老库没有 deleted_at_ms 列");

            await NovelMasterBootstrap.init(conn);

            assert.equal(await columnType(conn, "deleted_at_ms"), "INTEGER");
            for (const column of RETIRED_COPY_COLUMNS) {
                assert.equal(await columnType(conn, column), undefined, `老库不应被列对齐补回 ${column}`);
            }
            const rows = await conn.query<{ deleted_at_ms: number | null }>("SELECT deleted_at_ms FROM chat_session WHERE id = 'legacy'");
            assert.equal(rows[0]!.deleted_at_ms, null);
        } finally {
            await conn.close();
        }
    });

    it("迁移清掉 copying 占位及关联数据、failed 保留为普通会话，并删除复制三列", async () => {
        const conn = await openInMemoryConnection();
        try {
            await NovelMasterBootstrap.init(conn);
            for (const [column, type] of [["copy_status", "TEXT"], ["copy_source_session_id", "TEXT"], ["copy_source_seq", "INTEGER"]] as const) {
                await conn.execute(`ALTER TABLE chat_session ADD COLUMN ${column} ${type} NULL`);
            }
            await conn.execute(`
                INSERT INTO chat_session (id, project_id, title, created_at_ms, updated_at_ms, copy_status, copy_source_session_id, copy_source_seq)
                VALUES ('copying-1', 'p-old', 'src_1', 1, 1, 'copying', 'src-1', 2)
            `);
            await conn.execute(`
                INSERT INTO chat_session (id, project_id, title, created_at_ms, updated_at_ms, copy_status, copy_source_session_id, copy_source_seq)
                VALUES ('failed-1', 'p-old', 'failed-copy', 1, 1, 'failed', 'src-1', 3)
            `);
            const root = "/projects/p-old/sessions/copying-1";
            for (const [id, sessionId, seq] of [["copy-m1", "copying-1", 1], ["copy-m2", "copying-1", 2], ["failed-m1", "failed-1", 1]] as const) {
                await conn.execute(
                    "INSERT INTO chat_message (id, session_id, seq, role, content_json, created_at_ms) VALUES (?, ?, ?, 'user', '{\"blocks\":[{\"type\":\"text\",\"text\":\"m\"}]}', 1)",
                    [id, sessionId, seq],
                );
            }
            // 模拟退役前的快照表形态：旧记录 + 消息指针列（迁移清理无引用记录后退役列由后续迁移处理）。
            await conn.execute("CREATE TABLE checkpoint_record (record_hash TEXT PRIMARY KEY, payload TEXT NOT NULL)");
            await conn.execute("INSERT INTO checkpoint_record (record_hash, payload) VALUES ('rec-copy', 'p')");
            await conn.execute("ALTER TABLE chat_message ADD COLUMN checkpoint_record_hash TEXT NULL");
            await conn.execute("UPDATE chat_message SET checkpoint_record_hash = 'rec-copy' WHERE id = 'copy-m1'");
            await conn.execute("INSERT INTO session_kkv_entry (session_id, domain, key, value) VALUES ('copying-1', 'test', 'k', 'v')");
            await conn.execute("INSERT INTO session_run_state (session_id, project_id, run_id, status, started_at_ms, updated_at_ms) VALUES ('copying-1', 'p-old', 'r1', 'settled', 1, 1)");
            await conn.execute("INSERT INTO session_file_cache_blob (content_hash, encoding, bytes, byte_len) VALUES ('fc-hash', 'zlib', X'00', 1)");
            await conn.execute("INSERT INTO session_file_cache_entry (session_id, key, content_hash, mtime_ms) VALUES ('copying-1', 'k', 'fc-hash', 1)");
            await conn.execute("INSERT INTO vfs_content_blob (content_hash, encoding, bytes, byte_len, ref_count) VALUES ('hash-copy', 'zlib', X'00', 1, 0)");
            await conn.execute(`INSERT INTO vfs_entry (path, parent_path, entry_kind, content_hash, head_version, mtime_ms) VALUES ('${root}/workplace/note.md', '${root}/workplace', 'file', 'hash-copy', 1, 1)`);
            await conn.execute(`INSERT INTO vfs_revision (version, path, status, mtime_ms, content_hash, source) VALUES (1, '${root}/workplace/note.md', 'active', 1, 'hash-copy', 'user')`);

            await conn.execute("DELETE FROM schema_migrations WHERE id = ?", [MIGRATION_ID]);
            await conn.execute(`PRAGMA user_version = ${SCHEMA_BOOT_VERSION - 1}`);
            await NovelMasterBootstrap.init(conn);

            for (const column of RETIRED_COPY_COLUMNS) {
                assert.equal(await columnType(conn, column), undefined, `${column} 应被删除`);
            }
            assert.equal(await rowCount(conn, "chat_session", "id = 'copying-1'"), 0, "copying 占位行应删除");
            assert.equal(await rowCount(conn, "chat_message", "session_id = 'copying-1'"), 0, "copying 占位的消息应删除");
            assert.equal(await rowCount(conn, "checkpoint_record", "record_hash = 'rec-copy'"), 0, "孤立检查点记录应回收");
            assert.equal(await rowCount(conn, "session_kkv_entry", "session_id = 'copying-1'"), 0, "copying 占位的 KKV 应删除");
            assert.equal(await rowCount(conn, "session_run_state", "session_id = 'copying-1'"), 0, "copying 占位的运行状态应删除");
            assert.equal(await rowCount(conn, "session_file_cache_entry", "session_id = 'copying-1'"), 0, "copying 占位的文件缓存引用应删除");
            assert.equal(await rowCount(conn, "session_file_cache_blob", "content_hash = 'fc-hash'"), 0, "孤立文件缓存 blob 应回收");
            assert.equal(await rowCount(conn, "vfs_entry", `path LIKE '${root}/%'`), 0, "copying 占位的 VFS 条目应删除");
            assert.equal(await rowCount(conn, "vfs_revision", `path LIKE '${root}/%'`), 0, "copying 占位的版本记录应删除");
            assert.equal(await rowCount(conn, "vfs_content_blob", "content_hash = 'hash-copy'"), 0, "无引用 blob 应回收");

            assert.equal(await rowCount(conn, "chat_session", "id = 'failed-1'"), 1, "failed 行保留");
            assert.equal(await rowCount(conn, "chat_message", "session_id = 'failed-1'"), 1, "failed 行已有消息保留");

            await conn.execute("DELETE FROM schema_migrations WHERE id = ?", [MIGRATION_ID]);
            await NovelMasterBootstrap.init(conn);
            assert.equal(await rowCount(conn, "chat_session", "id = 'failed-1'"), 1, "再跑迁移幂等，failed 行仍在");
            assert.equal(await rowCount(conn, "chat_message", "session_id = 'failed-1'"), 1);
        } finally {
            await conn.close();
        }
    });
});
