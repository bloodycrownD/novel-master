/**
 * WAL 文件库上的备份导出：checkpoint 必须截断 WAL 且 busy=0，导出副本旁不残留 -wal。
 *
 * 内存库上 journal_mode=WAL 静默无效，这里每个用例各开一个 mkdtemp 文件库，
 * 并由本文件自己执行 PRAGMA journal_mode=WAL（不依赖 bootstrap 的 PRAGMA）。
 *
 * @module test/db-backup/export-database-backup-wal
 */
import assert from "node:assert/strict";
import { copyFile } from "node:fs/promises";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { TdbcOpen } from "@novel-master/core/common";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import { NovelMasterBootstrap } from "../../src/internal/bootstrap/novel-master-bootstrap.js";
import { AppError, Result } from "@novel-master/core/common";
import { BetterSqlite3Register, BETTER_SQLITE3_DRIVER_NAME } from "@novel-master/tdbc-driver-better-sqlite3";
import {  freshCore, getInternalRow  } from "../helpers/fresh-core.js";

const tempDirs: string[] = [];

afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function makeTempDir(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), "nm-export-wal-"));
    tempDirs.push(dir);
    return dir;
}

/** 打开文件库、建表、由本函数切到 WAL。 */
async function openWalFileDb(): Promise<{conn: TdbcConnection; dbPath: string}> {
    BetterSqlite3Register.register();
    const dir = await makeTempDir();
    const dbPath = join(dir, "wal.db");
    const conn = await TdbcOpen.open(`tdbc:sqlite:file:${dbPath}`, { driver: BETTER_SQLITE3_DRIVER_NAME });
    await NovelMasterBootstrap.init(conn);
    const mode = await conn.query<{ journal_mode: string }>("PRAGMA journal_mode=WAL");
    assert.equal(mode[0]?.journal_mode, "wal", "前提：文件库必须已切到 WAL，否则下面的断言测不到东西");
    return { conn, dbPath };
}

/** 与两端 connection 模块同款的 TRUNCATE checkpoint（两端实现各自在 app 侧单测覆盖）。 */
async function checkpointTruncate(conn: TdbcConnection): Promise<Result<void, AppError>> {
    const rows = await conn.query<{ busy: number }>("PRAGMA wal_checkpoint(TRUNCATE)");
    if (rows[0]?.busy !== 0) {
        return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: "checkpoint busy" }));
    }
    return Result.ok(undefined);
}

async function fileExists(path: string): Promise<boolean> {
    try {
        await stat(path);
        return true;
    } catch {
        return false;
    }
}

describe("WAL 文件库上的备份导出", () => {
    it("导出完成后副本旁没有残留 -wal/-shm，且副本里服务商三表已清空", async () => {
        const { conn, dbPath } = await openWalFileDb();
        const destPath = `${dbPath}.export.db`;
        try {
            await conn.execute("INSERT INTO chat_project (id, name, agent_config_json, created_at_ms, updated_at_ms) VALUES (?, ?, NULL, ?, ?)", ["p1", "wal-project", 1, 1]);
            await conn.execute("INSERT INTO llm_provider (id, protocol, base_url, display_name, headers_json, is_builtin, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [
                "custom-openai", "openai", "https://api.example.com/v1", "Custom OpenAI", "{}", 0, 1, 1,
            ]);
            await conn.execute("INSERT INTO secret (ref, ciphertext, algo, updated_at_ms) VALUES (?, ?, ?, ?)", [
                "provider/custom-openai/apiKey", "ciphertext-test", "dpapi-v1", 1,
            ]);

            // 对象装配拍板②：DatabaseBackupExport 对象字面量补成类登记内部行
            // databaseBackupExport，conn 经 CoreContainer 取当代条目（freshCore 装入），
            // toPath 实例方法不再吃 conn。
            freshCore(conn);
            const outcome = await getInternalRow("databaseBackupExport").toPath(destPath, { getConnection: async () => conn, checkpointDatabase: checkpointTruncate, resolveDbPath: () => dbPath, copyFile });
            assert.equal(outcome.kind, "completed");

            assert.equal(await fileExists(`${destPath}-wal`), false, "导出副本旁不得残留 -wal");
            assert.equal(await fileExists(`${destPath}-shm`), false, "导出副本旁不得残留 -shm");

            // 副本脱离主库连接单独打开：数据都在主文件里、三张服务商表为空。
            const copy = await TdbcOpen.open(`tdbc:sqlite:file:${destPath}`, { driver: BETTER_SQLITE3_DRIVER_NAME });
            try {
                const projects = await copy.query<{ name: string }>("SELECT name FROM chat_project");
                assert.deepEqual(projects.map((row) => row.name), ["wal-project"], "checkpoint 后拷贝的副本必须包含主库里的数据");
                for (const table of ["llm_provider", "llm_saved_model", "secret"]) {
                    assert.deepEqual(await copy.query(`SELECT * FROM ${table}`), [], `${table} 应已被 scrub 清空`);
                }
            } finally {
                await copy.close();
            }
            // 副本头两处写版本字节是 WAL 标记（2），所以副本自身仍会按 WAL 打开。
            const header = await readFile(destPath);
            assert.equal(header.readUInt8(18), 2);
            assert.equal(header.readUInt8(19), 2);
        } finally {
            await conn.close();
        }
    });

    it("checkpoint 返回 busy≠0 时导出失败且不拷贝", async () => {
        const dir = await makeTempDir();
        const srcPath = join(dir, "would-be.db");
        const destPath = join(dir, "export.db");
        const conn = await TdbcOpen.open(`tdbc:sqlite:file:${srcPath}`, { driver: BETTER_SQLITE3_DRIVER_NAME });
        try {
            await conn.execute("CREATE TABLE t (v TEXT)");
            await conn.execute("INSERT INTO t VALUES ('x')");
            let copied = false;
            const busy = new AppError("INFRA_UNEXPECTED_ERROR", { detail: "busy" });
            freshCore(conn);
            const outcome = await getInternalRow("databaseBackupExport").toPath(destPath, {
                getConnection: async () => conn,
                checkpointDatabase: async () => Result.err(busy),
                resolveDbPath: () => srcPath,
                copyFile: async (from, to) => {
                    copied = true;
                    await copyFile(from, to);
                },
            });
            assert.equal(outcome.kind, "failed");
            if (outcome.kind === "failed") assert.equal(outcome.error, busy, "错误必须是 checkpoint 给出的那一个");
            assert.equal(copied, false, "checkpoint 未截断时不得拷贝库文件");
        } finally {
            await conn.close();
        }
    });

    it("有读事务挡着时 TRUNCATE checkpoint 如实返回 busy=1", async () => {
        const { conn, dbPath } = await openWalFileDb();
        const reader = await TdbcOpen.open(`tdbc:sqlite:file:${dbPath}`, { driver: BETTER_SQLITE3_DRIVER_NAME });
        try {
            await conn.execute("INSERT INTO chat_project (id, name, agent_config_json, created_at_ms, updated_at_ms) VALUES (?, ?, NULL, ?, ?)", ["p1", "wal-project", 1, 1]);
            // 第二个连接持有一个旧的读快照：它看不到后面写入的帧，checkpoint 不能越过它截断。
            await reader.execute("BEGIN");
            await reader.query("SELECT count(*) AS n FROM chat_project");
            await conn.execute("INSERT INTO chat_project (id, name, agent_config_json, created_at_ms, updated_at_ms) VALUES (?, ?, NULL, ?, ?)", ["p2", "after-snapshot", 1, 1]);

            const rows = await conn.query<{ busy: number; log: number; checkpointed: number }>("PRAGMA wal_checkpoint(TRUNCATE)");
            assert.equal(rows[0]?.busy, 1, "有读快照挡着时 busy 必须是 1");
            assert.equal((await checkpointTruncate(conn)).ok, false);

            await reader.execute("COMMIT");
            assert.equal((await checkpointTruncate(conn)).ok, true, "读快照释放后 checkpoint 必须成功");
        } finally {
            await reader.close();
            await conn.close();
        }
    });
});
