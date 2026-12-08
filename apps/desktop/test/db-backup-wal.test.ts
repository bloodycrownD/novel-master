/**
 * WAL 下 desktop 备份的 checkpoint 与导入（mobile-refactor-sidebar Step 11a）。
 *
 * - `DesktopDb.checkpoint`：TRUNCATE 后 WAL 文件归零；有读快照挡着时返回 Err（busy≠0）。
 * - 导入：回退副本在连接关闭之后拷（副本完整，含关闭前还在 -wal 里的写入）；
 *   覆盖后主库旁的 `-wal`/`-shm` 被清掉。
 *
 * WAL 由本文件自己切（`PRAGMA journal_mode=WAL`），不依赖 bootstrap 的 PRAGMA。
 *
 * @module test/db-backup-wal
 */
import assert from "node:assert/strict";
import { copyFile, stat, unlink, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { TdbcOpen } from "@novel-master/core/driver/tdbc";
import { DbBackupService } from "../src/main/services/db-backup.service.js";
import { DesktopDb } from "../src/main/runtime/desktop-runtime-singleton.js";
import { DesktopRuntimeSingleton } from "../src/main/runtime/desktop-runtime-singleton.js";
import { DesktopDbPath } from "../src/main/runtime/desktop-runtime-singleton.js";
import { setupDesktopDbTestEnv, teardownDesktopDbTestEnv } from "./desktop-db-test-env.js";

describe("desktop 备份 WAL（Step 11a）", () => {
    let tempDir: string;
    let dbPath: string;
    let bakPath: string;

    before(async () => {
        ({ tempDir } = await setupDesktopDbTestEnv("nm-desktop-backup-wal-"));
        const built = await DesktopRuntimeSingleton.get();
        if (!built.ok) throw built.error;
        const mode = await built.value.conn.query<{ journal_mode: string }>("PRAGMA journal_mode=WAL");
        assert.equal(mode[0]?.journal_mode, "wal", "前提：文件库必须已切到 WAL");
        dbPath = DesktopDbPath.resolve();
        bakPath = `${dbPath}.nmbackup.bak`;
    });

    after(async () => {
        DbBackupService.setFsOpsForTest(null);
        await teardownDesktopDbTestEnv(tempDir);
    });

    async function fileSize(path: string): Promise<number> {
        return (await stat(path)).size;
    }

    it("checkpoint 走 TRUNCATE：WAL 归零并返回 Ok", async () => {
        const built = await DesktopRuntimeSingleton.get();
        if (!built.ok) throw built.error;
        await built.value.conn.execute("CREATE TABLE IF NOT EXISTS wal_probe (v TEXT)");
        await built.value.conn.execute("INSERT INTO wal_probe (v) VALUES ('in-wal')");
        assert.ok((await fileSize(`${dbPath}-wal`)) > 0, "前提：写入后 -wal 必须有内容");

        const checkpointed = await DesktopDb.checkpoint(built.value.conn);
        assert.equal(checkpointed.ok, true, "无读快照时 checkpoint 必须成功");
        assert.equal(await fileSize(`${dbPath}-wal`), 0, "TRUNCATE 后 -wal 必须归零");
    });

    it("有读快照挡着时 checkpoint 返回 Err（busy≠0），导出随之失败且不产出副本", async () => {
        const built = await DesktopRuntimeSingleton.get();
        if (!built.ok) throw built.error;
        const reader = await TdbcOpen.open(`tdbc:sqlite:file:${DesktopDbPath.resolve()}`, { driver: "better-sqlite3" });
        const destPath = join(tempDir, "busy-export.db");
        try {
            await reader.execute("BEGIN");
            await reader.query("SELECT count(*) AS n FROM wal_probe");
            await built.value.conn.execute("INSERT INTO wal_probe (v) VALUES ('after-snapshot')");

            assert.equal((await DesktopDb.checkpoint(built.value.conn)).ok, false, "有读快照时 checkpoint 必须如实报失败");
            const outcome = await DbBackupService.exportToPath(built.value, destPath);
            assert.equal(outcome.kind, "failed", "checkpoint 未截断时导出必须失败");
            assert.equal(existsSync(destPath), false, "导出失败时不得留下副本");
        } finally {
            await reader.execute("COMMIT");
            await reader.close();
        }
        assert.equal((await DesktopDb.checkpoint(built.value.conn)).ok, true, "读快照释放后恢复成功");
    });

    it("导入：回退副本在连接关闭后拷（含 -wal 里的写入），覆盖后清掉 -wal/-shm", async () => {
        const built = await DesktopRuntimeSingleton.get();
        if (!built.ok) throw built.error;
        // 本地快照作为导入源：wal_probe 里是前两个用例留下的两行。
        const srcPath = join(tempDir, "import-src.db");
        await DbBackupService.exportToPath(built.value, srcPath);

        await built.value.conn.execute("DELETE FROM wal_probe");
        await built.value.conn.execute("INSERT INTO wal_probe (v) VALUES ('only-in-wal')");
        assert.ok((await fileSize(`${dbPath}-wal`)) > 0, "前提：这行写入只在 -wal 里");

        const realCopyFile = copyFile;
        const realUnlink = unlink;
        // 成功导入时 finally 会删掉回退副本；删之前留一份到别处供断言。
        const keptBakPath = join(tempDir, "kept-bak.db");
        let bakCopiedAfterClose = false;
        let sidecarsInjected = false;
        DbBackupService.setFsOpsForTest({
            copyFile: (async (from: string, to: string) => {
                if (to === bakPath) {
                    // 回退副本拷贝的瞬间：runtime 句柄已丢、旧连接已关。
                    let closed = false;
                    await built.value.conn.execute("SELECT 1").then(() => undefined, () => { closed = true; });
                    bakCopiedAfterClose = DesktopRuntimeSingleton.peek() === undefined && closed;
                }
                await realCopyFile(from, to);
                if (to === dbPath) {
                    // 模拟旧库残留的事务日志：覆盖之后出现在主库旁。
                    await writeFile(`${dbPath}-wal`, "stale-wal");
                    await writeFile(`${dbPath}-shm`, "stale-shm");
                    sidecarsInjected = true;
                }
            }) as unknown as typeof copyFile,
            unlink: (async (path: string) => {
                if (path === bakPath) await realCopyFile(bakPath, keptBakPath);
                await realUnlink(path);
            }) as typeof unlink,
        });
        try {
            const imported = await DbBackupService.importFromPath(srcPath);
            assert.ok(imported.ok, `导入应成功：${imported.ok ? "" : imported.error.message}`);
        } finally {
            DbBackupService.setFsOpsForTest(null);
        }

        assert.equal(sidecarsInjected, true, "前提：注入的残留必须发生在覆盖之后");
        assert.equal(existsSync(`${dbPath}-wal`), false, "导入后不得残留 -wal");
        assert.equal(existsSync(`${dbPath}-shm`), false, "导入后不得残留 -shm");
        assert.equal(bakCopiedAfterClose, true, "回退副本必须在连接关闭之后拷");

        // 回退副本完整：关闭前只在 -wal 里的那行已经在副本的主文件里。
        const bak = await TdbcOpen.open(`tdbc:sqlite:file:${keptBakPath}`, { driver: "better-sqlite3" });
        try {
            const rows = await bak.query<{ v: string }>("SELECT v FROM wal_probe");
            assert.deepEqual(rows.map((row) => row.v), ["only-in-wal"], "回退副本必须包含关闭前还在 -wal 里的写入");
        } finally {
            await bak.close();
        }
        // 活动库已是导入的快照。
        const rebuilt = await DesktopRuntimeSingleton.get();
        if (!rebuilt.ok) throw rebuilt.error;
        const live = await rebuilt.value.conn.query<{ v: string }>("SELECT v FROM wal_probe ORDER BY rowid");
        assert.deepEqual(live.map((row) => row.v), ["in-wal", "after-snapshot"], "活动库应为导入的备份");
    });
});

