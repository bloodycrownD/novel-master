/**
 * WAL 开库测试：bootstrap 在进入事务前、快路径提前返回之前执行两条 PRAGMA。
 *
 * 内存库上 `journal_mode=WAL` 静默无效，这里用临时目录里的文件库。
 * better-sqlite3 自带的 busy_timeout 默认就是 5000，所以「每次打开都设」这条
 * 要先把连接的 busy_timeout 改成别的值再 bootstrap，断言才有牙。
 *
 * @module test/bootstrap/wal-pragma.test
 */

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { TdbcOpen } from "@novel-master/core/common";
import type { Row, TdbcConnection } from "@novel-master/core/driver/tdbc";
import { NovelMasterBootstrap, SCHEMA_BOOT_VERSION } from "../../src/internal/bootstrap/novel-master-bootstrap.js";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";

async function openFileConnection(dbPath: string): Promise<TdbcConnection> {
    BetterSqlite3Register.register();
    return await TdbcOpen.open(`tdbc:sqlite:file:${dbPath}`, { driver: BETTER_SQLITE3_DRIVER_NAME, filename: dbPath });
}

async function scalar<T>(conn: TdbcConnection, sql: string): Promise<T> {
    const rows = await conn.query<Row>(sql);
    return Object.values(rows[0]!)[0] as T;
}

describe("WAL：bootstrap 开库", () => {
    it("T-C5: 文件库 bootstrap 后为 wal，重开连接仍是 wal", async () => {
        const dir = await mkdtemp(join(tmpdir(), "nm-wal-"));
        const dbPath = join(dir, "novel.db");
        try {
            const conn = await openFileConnection(dbPath);
            assert.equal(await scalar<string>(conn, "PRAGMA journal_mode"), "delete", "前置：新库默认不是 wal");
            await NovelMasterBootstrap.init(conn);
            assert.equal(await scalar<string>(conn, "PRAGMA journal_mode"), "wal");
            await conn.close();

            // WAL 是库文件的持久属性：不跑 bootstrap 的新连接读到的也是 wal。
            const reopened = await openFileConnection(dbPath);
            assert.equal(await scalar<string>(reopened, "PRAGMA journal_mode"), "wal");
            await reopened.close();
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    it("T-C5: 版本已最新的库再次打开（快路径）仍设 busy_timeout", async () => {
        const dir = await mkdtemp(join(tmpdir(), "nm-busy-"));
        const dbPath = join(dir, "novel.db");
        try {
            const first = await openFileConnection(dbPath);
            await NovelMasterBootstrap.init(first);
            assert.equal(await scalar<number>(first, "PRAGMA busy_timeout"), 5000);
            await first.close();

            const second = await openFileConnection(dbPath);
            try {
                await second.execute("PRAGMA busy_timeout = 1");
                assert.equal(await scalar<number>(second, "PRAGMA busy_timeout"), 1, "前置：这次连接的 busy_timeout 不是 5000");
                assert.equal(await scalar<number>(second, "PRAGMA user_version"), SCHEMA_BOOT_VERSION, "前置：走快路径");

                await NovelMasterBootstrap.init(second);

                assert.equal(await scalar<number>(second, "PRAGMA busy_timeout"), 5000);
            } finally {
                await second.close();
            }
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
});
