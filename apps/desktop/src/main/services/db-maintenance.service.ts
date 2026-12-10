/**
 * Desktop 数据库维护（数据清理）服务：存储统计 + 执行清理维护链路。
 *
 * R11 缩壳：AGENT_BUSY 守卫、取消 scope（`ABORT_KEY.dbMaintenance(runId)` 登记）
 * 与入口检查点都住核心 `MaintenanceService.runMaintenance`（守卫经注入 tracker，
 * 键与触发条件不变，红线 R4）；本壳保留 desktop 的云同步/维护互斥守卫、
 * WAL checkpoint 与前后体积采样。
 *
 * @module services/db-maintenance
 */
import { stat } from "node:fs/promises";
import { MaintenanceService } from "@novel-master/core/service/maintenance";
import { AppError } from "@novel-master/core/common";
import { Result, Outcome } from "@novel-master/core/common";
import { DesktopRuntimeSingleton } from "../runtime/desktop-runtime-singleton.js";
import { DesktopDbPath } from "../runtime/desktop-runtime-singleton.js";
import { syncBusy } from "./cloud-sync.service.js";
import { maintenanceBusy } from "./db-maintenance-busy.js";

export const DbMaintenanceService = {
    /** 采样存储统计：库文件体积（main 侧 stat）+ freelist 可回收量（core PRAGMA）。 */
    async getStats(): Promise<Result<{ fileBytes: number; reclaimableBytes: number }, AppError>> {
        // 先确保 runtime/库文件就绪再 stat：并行赛跑会在冷启动（库尚未
        // bootstrap 落盘）时拿到 ENOENT。装配的已知失败沿 Result 上行（错误通道迁移七期）。
        const built = await DesktopRuntimeSingleton.get();
        if (!built.ok) return Result.err(built.error);
        const runtime = built.value;
        const fileInfo = await stat(DesktopDbPath.resolve());
        const storage = await MaintenanceService.storageStats(runtime.conn);
        return Result.ok({
            fileBytes: fileInfo.size,
            reclaimableBytes: storage.reclaimableBytes,
        });
    },

    /**
     * 执行数据清理：checkpoint(TRUNCATE) → stat 前体积 → core 维护链路（缓存
     * GC → checkpoint → VACUUM；AGENT_BUSY 守卫与入口检查点在核心入口，取消
     * 只落在入口检查点）→ checkpoint(TRUNCATE) → stat 后体积。
   *
   * better-sqlite3 的 VACUUM 是同步执行，期间 main 事件循环冻结——所以
   * busy 必须在进入本函数后立刻置位（renderer 侧也不得不前置 busy，不
   * 能依赖 main 推送），并用 try/finally 保证任何失败路径都复位。
   */
    async run(options?: { readonly runId?: string }): Promise<Outcome<{ beforeBytes: number; afterBytes: number }>> {
        if (syncBusy.isBusy()) {
            return { kind: "failed", error: new AppError("CLI_INVALID_ARGUMENT", { detail: "云同步进行中，请稍后再操作" }) };
        }
        if (maintenanceBusy.isBusy()) {
            return { kind: "failed", error: new AppError("CLI_INVALID_ARGUMENT", { detail: "数据清理进行中，请稍后再操作" }) };
        }
        maintenanceBusy.set(true);
        try {
            // 与 getStats 同口径：先确保 runtime/库文件就绪再 stat，冷启动
            // （库尚未 bootstrap 落盘）时避免 ENOENT。装配的已知失败沿 Outcome
            // 上行（错误通道迁移十九期），busy 由 finally 复位。
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return { kind: "failed", error: built.error };
            const runtime = built.value;
            const dbPath = DesktopDbPath.resolve();
            // WAL 模式下数据先落在 -wal：维护前的数据（含启动建表）多半还在
            // -wal 里，VACUUM 的产物也写进 -wal。前后都只量主库文件，所以两次
            // stat 前都要把 -wal 全部并回并清空，否则前小后大。
            await runtime.conn.execute("PRAGMA wal_checkpoint(TRUNCATE)");
            const beforeInfo = await stat(dbPath);
            // cancel 现值逐字（spec §二取消定案）：数据清理 {}（覆盖式登记、无 deadline）。
            const outcome = await MaintenanceService.runMaintenance(runtime.conn, { runId: options?.runId, cancel: {} });
            if (outcome.kind === "failed") return { kind: "failed", error: outcome.error };
            if (outcome.kind !== "completed") return outcome;
            await runtime.conn.execute("PRAGMA wal_checkpoint(TRUNCATE)");
            const afterInfo = await stat(dbPath);
            return {
                kind: "completed",
                value: {
                    beforeBytes: beforeInfo.size,
                    afterBytes: afterInfo.size,
                },
            };
        } finally {
            maintenanceBusy.set(false);
        }
    },
} as const;
