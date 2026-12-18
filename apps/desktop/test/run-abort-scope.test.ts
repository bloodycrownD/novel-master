/**
 * 取消链路入口检查点测试（T-S15 的「入口前已 abort」形态，编排下沉核心后的锁点）：
 * 六类长任务编排（备份导出 / 导入、数据清理、cloud-sync pull/push、手动压缩）的
 * scope 创建、`ABORT_KEY.*` 登记与入口检查点在 R10/R12/R21 后全部住核心服务成员
 * （`cancel` 数据参数承载差异），desktop 测试改锁「核心编排的入口检查点仍然生效」：
 * - maintenance / compaction：`cancel.signal` 注入已 abort 的裸 signal——core
 *   buildScope 的 reconcile 通道立即 user-stop 中断，入口检查点（登记之后、
 *   副作用之前）当轮命中返回 `cancelled{reason:"user-stop"}`；
 * - cloud-sync：caller checkpoint（desktop 壳 pull/push 的 options.checkpoint）
 *   在核心 flow 的入口检查点（登记之后、进入协调器之前）被合并消费。
 *
 * 断言目标与迁移前逐字同义：已 abort ⇒ 不进入副作用（不拷贝 / 不 VACUUM / 不
 * 进同步与换库窗口 / 不 hide），取消终态如实返回。
 *
 * 不可中断窗口的例外（backup import / db-maintenance / cloud-sync 尾段）不在这里
 * 断言 IPC_ABORTED——它们按自然终态 settle，见 spec T-S15 例外条款。
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { AppError, Cancelled, type Interrupt } from "@novel-master/core/common";
import { CloudSyncService } from "../src/main/services/cloud-sync.service.js";
import { DbBackupService } from "../src/main/services/db-backup.service.js";
import { DesktopRuntimeSingleton } from "../src/main/runtime/desktop-runtime-singleton.js";
import type { DesktopNovelMasterRuntime } from "../src/main/runtime/desktop-runtime-singleton.js";
import { setupDesktopDbTestEnv, teardownDesktopDbTestEnv } from "./desktop-db-test-env.js";

const CANCELLED = { kind: "cancelled", reason: "user-stop" } as const;

/** 入口前已 abort 的裸信号：core buildScope reconcile 立即 user-stop（入口检查点当轮命中）。 */
function preAbortedSignal(): AbortSignal {
    const controller = new AbortController();
    controller.abort();
    return controller.signal;
}

describe("六类长任务的入口检查点（T-S15）", () => {
    let tempDir: string;
    let rt: DesktopNovelMasterRuntime;

    before(async () => {
        ({ tempDir } = await setupDesktopDbTestEnv("nm-desktop-run-abort-"));
        const built = await DesktopRuntimeSingleton.get();
        if (!built.ok) throw built.error;
        rt = built.value;
        // cloud-sync 入口检查点在「已配置」预检之后（flow.pull 先读 config）：
        // 与 cloud-sync-pull-accounting 同款注入配置，让 pull/push 能走到入口检查点。
        const saved = await CloudSyncService.get();
        if (!saved.ok) throw saved.error;
        const configured = await saved.value.setConfig({
            endpoint: "https://s3.example.com",
            bucket: "test-bucket",
            region: "",
            pathPrefix: "novel-master/sync/",
            accessKeyId: "test-ak",
            secretAccessKey: "test-sk",
            forcePathStyle: true,
            deviceLabel: "测试设备",
        });
        assert.equal(configured.ok, true);
    });

    after(async () => {
        await teardownDesktopDbTestEnv(tempDir);
    });

    it("backup export：已 abort 时不进入拷贝", async () => {
        // export 的 scope 住核心编排（cancel 数据参数承载）；入口检查点在 copyFile
        // 之前，目标路径不会被写入。
        assert.deepEqual(await DbBackupService.exportToPath(rt, join(tempDir, "abort-export.db"), { cancel: { signal: preAbortedSignal() } }), CANCELLED);
    });

    it("backup import：已 abort 时不进入替换事务", async () => {
        // 导入壳是 Result 通道（取消不是错误，只能以 AbortError 上行——db-backup
        // outcomeToImportResult 的取消映射）；入口检查点先于 close/替换/restore，
        // 库文件不被触碰。
        await assert.rejects(
            () => DbBackupService.importFromPath(join(tempDir, "abort-import.db"), { cancel: { signal: preAbortedSignal() } }),
            (error: unknown) => error instanceof Error && error.name === "AbortError",
        );
    });

    it("db-maintenance：已 abort 时不进入 VACUUM 链路", async () => {
        // 对象装配改道：runMaintenance 的连接依赖参数改类内取值属性（对象装配拍板②），调用只传数据参数，服务经 runtime 的 maintenance 行字段取。
        assert.deepEqual(await rt.maintenance.runMaintenance({ cancel: { signal: preAbortedSignal() } }), CANCELLED);
    });

    it("db-maintenance：正常路径结束后释放 registry 登记", async () => {
        // 登记表核心自持（R11 后 desktop 不再持有 abortRegistry），释放语义改经
        // 独占 claim 观测：首跑（覆盖式登记）正常完成 ⇒ finally 反注册 ⇒ 同 key
        // 的 exclusive claim 第二跑能拿到（若未释放，tryRegister 撞键返回 conflict）。
        const first = await rt.maintenance.runMaintenance({ runId: "m1", cancel: {} });
        assert.equal(first.kind, "completed");
        const second = await rt.maintenance.runMaintenance({ runId: "m1", cancel: { exclusive: true, conflictError: new AppError("CLI_INVALID_ARGUMENT", { detail: "上轮登记未释放" }) } });
        assert.equal(second.kind, "completed", "首跑完成后独占 claim 不得撞键（登记必须已反注册）");
    });

    it("cloud-sync pull / push：已 abort 时不进入同步与换库窗口", async () => {
        const serviceR = await CloudSyncService.get();
        if (!serviceR.ok) throw serviceR.error;
        // caller checkpoint（壳 options.checkpoint）在核心 flow 的入口检查点被合并
        // 消费：命中即 AbortError 沿异常通道原样上抛（handler 边界映射 IPC_ABORTED）。
        const stopped: Interrupt = { kind: "cancelled", reason: "user-stop" };
        const isAbortLike = (error: unknown): boolean => error instanceof Error && error.name === "AbortError";
        await assert.rejects(() => serviceR.value.pull({ checkpoint: () => stopped }), isAbortLike);
        await assert.rejects(() => serviceR.value.push({ checkpoint: () => stopped }), isAbortLike);
    });

    it("compaction：已 abort 时不进入 hide / KKV 清理", async () => {
        const outcome = await rt.compactionRun.runManualCompaction({ projectId: "project-1", sessionId: "session-1", cancel: { signal: preAbortedSignal() } });
        // 取消分支是数据类 Cancelled（名字表：取消走 Outcome 数据类，不再是字面量）。
        assert.deepEqual(outcome, new Cancelled("user-stop"));
    });
});
