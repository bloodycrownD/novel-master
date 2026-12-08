/**
 * chat_project.deleted_at_ms 列：新建库由 DDL 直接建出；老库（无该列、user_version 落后一代）
 * bootstrap 后由列对齐补上。
 *
 * @module test/bootstrap/project-soft-delete-schema
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { NovelMasterBootstrap } from "@novel-master/core"
import { TdbcOpen, type TdbcConnection } from "@novel-master/core/driver/tdbc";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import { SCHEMA_BOOT_VERSION } from "../../src/internal/bootstrap/novel-master-bootstrap.js";
import { SqliteProjectRepository } from "../../src/internal/domain/repo/chat/impl/sqlite-project.repository.js";

async function openInMemoryConnection(): Promise<TdbcConnection> {
    BetterSqlite3Register.register();
    return await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
}

async function columnType(conn: TdbcConnection, column: string): Promise<string | undefined> {
    const rows = await conn.query<{ name: string; type: string }>(`SELECT name, type FROM pragma_table_info('chat_project')`);
    return rows.find((row) => row.name === column)?.type;
}

describe("chat_project.deleted_at_ms schema 升级", () => {
    it("新建库 bootstrap 后有 deleted_at_ms 列且 list 过滤已标记行", async () => {
        const conn = await openInMemoryConnection();
        try {
            await NovelMasterBootstrap.init(conn);
            assert.equal(await columnType(conn, "deleted_at_ms"), "INTEGER");
            const rows = await conn.query<{ user_version: number }>("PRAGMA user_version");
            assert.equal(rows[0]!.user_version, SCHEMA_BOOT_VERSION);

            const repo = new SqliteProjectRepository(conn);
            const project = { id: "p-soft", name: "soft", createdAtMs: 1, updatedAtMs: 1 };
            await repo.insert(project);
            assert.equal(await repo.markDeleted([project.id], 123), 1);
            assert.equal((await repo.list()).length, 0);
            assert.equal((await repo.listDeleted()).map((p) => p.id).join(","), project.id);
            assert.equal(await repo.countAlive([project.id]), 0);
            assert.equal(await repo.isDeleted(project.id), true);
            assert.notEqual(await repo.findById(project.id), null, "findById 不过滤已标记行");
        } finally {
            await conn.close();
        }
    });

    it("老库（无该列、落后一代）bootstrap 后补上该列，存量行保持未标记", async () => {
        const conn = await openInMemoryConnection();
        try {
            await NovelMasterBootstrap.init(conn);
            await conn.execute("INSERT INTO chat_project (id, name, created_at_ms, updated_at_ms) VALUES ('legacy', '旧项目', 1, 1)");
            await conn.execute("ALTER TABLE chat_project DROP COLUMN deleted_at_ms");
            await conn.execute(`PRAGMA user_version = ${SCHEMA_BOOT_VERSION - 1}`);
            assert.equal(await columnType(conn, "deleted_at_ms"), undefined, "前置：老库没有该列");

            await NovelMasterBootstrap.init(conn);

            assert.equal(await columnType(conn, "deleted_at_ms"), "INTEGER");
            const rows = await conn.query<{ deleted_at_ms: number | null }>("SELECT deleted_at_ms FROM chat_project WHERE id = 'legacy'");
            assert.equal(rows[0]!.deleted_at_ms, null);
            assert.equal((await new SqliteProjectRepository(conn).list()).map((p) => p.id).join(","), "legacy");
        } finally {
            await conn.close();
        }
    });
});
