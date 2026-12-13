/**
 * chat_session 软删除 / 异步复制四列：新建库由 DDL 直接建出；老库（无该四列、
 * user_version 落后一代）bootstrap 后由列对齐补上。
 *
 * @module test/bootstrap/session-soft-delete-schema
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { NovelMasterBootstrap } from "@novel-master/core"
import { TdbcOpen } from "@novel-master/core/common";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import { SCHEMA_BOOT_VERSION } from "../../src/internal/bootstrap/novel-master-bootstrap.js";

const SOFT_DELETE_COLUMNS = ["deleted_at_ms", "copy_status", "copy_source_session_id", "copy_source_seq"] as const;

async function openInMemoryConnection(): Promise<TdbcConnection> {
    BetterSqlite3Register.register();
    return await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
}

async function columnType(conn: TdbcConnection, column: string): Promise<string | undefined> {
    const rows = await conn.query<{ name: string; type: string }>(`SELECT name, type FROM pragma_table_info('chat_session')`);
    return rows.find((row) => row.name === column)?.type;
}

describe("chat_session 软删除/复制四列 schema 升级", () => {
    it("新建库 bootstrap 后有四列且 user_version 升到当前版本", async () => {
        const conn = await openInMemoryConnection();
        try {
            await NovelMasterBootstrap.init(conn);
            for (const [column, type] of [["deleted_at_ms", "INTEGER"], ["copy_status", "TEXT"], ["copy_source_session_id", "TEXT"], ["copy_source_seq", "INTEGER"]] as const) {
                assert.equal(await columnType(conn, column), type, `新库应有 ${column} 列`);
            }
            const rows = await conn.query<{ user_version: number }>("PRAGMA user_version");
            assert.equal(rows[0]!.user_version, SCHEMA_BOOT_VERSION);
            assert.ok(SCHEMA_BOOT_VERSION >= 22, "软删除四列自 v22 起在 canonical DDL（vfs-unified-path bump 到 23 后仍应随建表落地）");
        } finally {
            await conn.close();
        }
    });

    it("老库（无四列、落后一代）bootstrap 后补上四列，存量行保持 NULL", async () => {
        const conn = await openInMemoryConnection();
        try {
            await NovelMasterBootstrap.init(conn);
            await conn.execute("INSERT INTO chat_session (id, project_id, created_at_ms, updated_at_ms) VALUES ('legacy', 'p-1', 1, 1)");
            for (const column of SOFT_DELETE_COLUMNS) {
                await conn.execute(`ALTER TABLE chat_session DROP COLUMN ${column}`);
            }
            await conn.execute(`PRAGMA user_version = ${SCHEMA_BOOT_VERSION - 1}`);
            assert.equal(await columnType(conn, "deleted_at_ms"), undefined, "前置：老库没有 deleted_at_ms 列");
            assert.equal(await columnType(conn, "copy_status"), undefined, "前置：老库没有 copy_status 列");

            await NovelMasterBootstrap.init(conn);

            assert.equal(await columnType(conn, "deleted_at_ms"), "INTEGER");
            assert.equal(await columnType(conn, "copy_status"), "TEXT");
            assert.equal(await columnType(conn, "copy_source_session_id"), "TEXT");
            assert.equal(await columnType(conn, "copy_source_seq"), "INTEGER");
            const rows = await conn.query<{ deleted_at_ms: number | null; copy_status: string | null }>("SELECT deleted_at_ms, copy_status FROM chat_session WHERE id = 'legacy'");
            assert.equal(rows[0]!.deleted_at_ms, null);
            assert.equal(rows[0]!.copy_status, null);
        } finally {
            await conn.close();
        }
    });
});
