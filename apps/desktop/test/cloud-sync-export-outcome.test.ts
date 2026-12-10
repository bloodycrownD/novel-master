/**
 * desktop 云同步 push 的快照导出必须把失败交给协调器（T-WAL-sync）。
 *
 * checkpoint 被读快照挡住时导出以 Outcome failed 返回且不产出文件；dbSync 若不看返回值，
 * 协调器会对不存在的导出文件 stat，push 报成 ENOENT 而不是「数据库导出失败」。
 *
 * 真库 + 内存版远端（与 cloud-sync-pull-accounting 同款注入点）。
 *
 * @module test/cloud-sync-export-outcome
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { TdbcOpen } from "@novel-master/core/driver/tdbc";
import { type ObjectStoragePort } from "@novel-master/core/driver/cloud-sync";
import { Result } from "@novel-master/core/common";
import { Path } from "@novel-master/core/common";
import { CloudSyncService } from "../src/main/services/cloud-sync.service.js";
import { CloudSync } from "../src/main/ipc/handlers/cloud-sync.js";
import { DesktopDbPath, DesktopRuntimeSingleton } from "../src/main/runtime/desktop-runtime-singleton.js";
import { setupDesktopDbTestEnv, teardownDesktopDbTestEnv } from "./desktop-db-test-env.js";

const PREFIX = "novel-master/sync/";

/** 内存版远端：只有状态对象（rev 0，与本地 lastSyncedRev=0 对齐；无锁），push 需要的上传面都返回成功。 */
async function createMemoryRemote(): Promise<ObjectStoragePort> {
    // 远端键派生（status.json 键与快照键）随 service-rules R12 收进核心服务实例成员：
    // 经 runtime 装配缝（cloudSyncSeams.service.remotePaths）取，与协调器同源。
    const rtR = await DesktopRuntimeSingleton.get();
    if (!rtR.ok) throw rtR.error;
    const remotePaths = rtR.value.cloudSyncSeams.service.remotePaths;
    const status = {
        schemaVersion: 1,
        rev: 0,
        snapshotKey: remotePaths.snapshotKey(PREFIX, 1),
        snapshotSha256: "sha-of-remote",
        snapshotBytes: 2,
        lock: null,
    };
    const encode = () => new TextEncoder().encode(JSON.stringify(status));
    const etag = "etag-1";
    return {
        async head(key) {
            return key === remotePaths.statusKey(PREFIX) ? { exists: true, etag, bytes: encode().length } : { exists: false };
        },
        async get() {
            return { body: encode(), etag };
        },
        async put() {
            return Result.ok({ etag: "etag-2" });
        },
        async putFile() {
            return Result.ok({ etag: "snap-etag" });
        },
    };
}

describe("cloud-sync push 的导出失败（T-WAL-sync）", () => {
    let tempDir: string;

    before(async () => {
        ({ tempDir } = await setupDesktopDbTestEnv("nm-desktop-sync-export-"));
        CloudSyncService.resetForTest();
        const saved = await CloudSync.setConfig({
            endpoint: "https://s3.example.com",
            bucket: "test-bucket",
            region: "",
            pathPrefix: Path.ensureTrailingSlash(PREFIX),
            accessKeyId: "test-ak",
            secretAccessKey: "test-sk",
            forcePathStyle: true,
            deviceLabel: "测试设备",
        });
        assert.equal(saved.ok, true);
    });

    after(async () => {
        CloudSyncService.setStorageOverrideForTest(null);
        CloudSyncService.resetForTest();
        await teardownDesktopDbTestEnv(tempDir);
    });

    it("checkpoint 被读快照挡住时 push 以「数据库导出失败」结束，而不是 ENOENT", async () => {
        CloudSyncService.setStorageOverrideForTest(await createMemoryRemote());
        // 第二个连接开着读事务并读过库：主连接的 wal_checkpoint(TRUNCATE) 返回 busy。
        const reader = await TdbcOpen.open(`tdbc:sqlite:file:${DesktopDbPath.resolve()}`, { driver: "better-sqlite3" });
        try {
            await reader.execute("BEGIN");
            await reader.query("SELECT count(*) AS n FROM chat_project");

            const pushed = await CloudSync.push();

            assert.equal(pushed.ok, false, "导出失败时 push 必须失败");
            if (pushed.ok) return;
            assert.equal(pushed.error.code, "INFRA_UNEXPECTED_ERROR");
            assert.match(pushed.error.message, /数据库导出失败/);
            assert.doesNotMatch(pushed.error.message, /ENOENT/);
        } finally {
            await reader.execute("COMMIT");
            await reader.close();
        }
    });
});

