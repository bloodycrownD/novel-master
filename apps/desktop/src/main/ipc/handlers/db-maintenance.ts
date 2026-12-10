/**
 * Database maintenance IPC — 存储统计与数据清理（GC + checkpoint + VACUUM）。
 *
 * 取消（service-rules §二取消定案）：scope 创建、`ABORT_KEY.dbMaintenance(runId)`
 * 登记、AGENT_BUSY 守卫与入口检查点全部住核心 `MaintenanceService.runMaintenance`
 * （R11，cancel `{}` 承载桌面现值：覆盖式登记、无 deadline）；`VACUUM / checkpoint`
 * 是 better-sqlite3 同步段，标为**不可中断窗口**——中止只能落在入口检查点，窗口内
 * 点击取消按自然终态 settle（T-S15 例外条款）。handler 边界只剩
 * `RunScope.abortable` 三分派转码。
 */
import type { DbMaintenanceResult, DbStatsResult, IpcResult } from "../../../../shared/ipc-types.js";
import { DesktopRuntimeSingleton } from "../../runtime/desktop-runtime-singleton.js";
import { DbMaintenanceService } from "../../services/db-maintenance.service.js";
import { FormatIpcError } from "../ipc-error.js";
import { IpcResults } from "../ipc-result.js";
import { RunScope } from "../run-scope.js";

/** 可选请求体：runId 只在会展示取消按钮的调用方生成。 */
export type DbMaintenanceRunRequest = { readonly runId?: string };

export const DbMaintenance = {
    async handleDbStats(): Promise<IpcResult<DbStatsResult>> {
        try {
            const stats = await DbMaintenanceService.getStats();
            // 装配的已知失败沿 Result 到达（错误通道迁移七期），就地转码。
            if (!stats.ok) return { ok: false, error: FormatIpcError.format(stats.error) };
            return { ok: true, data: stats.value };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    /**
   * 维护段：核心 runMaintenance 在**三重互斥守卫之后**执行入口检查点（策略表），
   * 之后进入不可中断窗口（VACUUM / checkpoint 同步段无法中途让出）。命中的中断
   * 由核心直接返回 `Outcome`，本层经 `RunScope.abortable` 统一转码。
   */
    async handle(req?: DbMaintenanceRunRequest): Promise<IpcResult<DbMaintenanceResult>> {
        const built = await DesktopRuntimeSingleton.get();
        if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
        return RunScope.abortable(() => DbMaintenanceService.run({ runId: req?.runId }));
    },
} as const;
