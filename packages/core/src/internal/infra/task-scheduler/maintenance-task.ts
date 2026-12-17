/**
 * 清理任务的契约：任务 id、每轮的预算与进度回调、任务接口。
 *
 * 清理不定时跑、也不在启动时跑，全部由用户在「数据配置 → 数据清理」里手动触发
 * （不看数据量的话清了也白清）；各任务由手动清理链 db-maintenance 按行现取、逐个 await。
 *
 * @module infra/task-scheduler/maintenance-task
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";

/** 清理任务 id。 */
export type MaintenanceTaskId = "version-cleanup" | "blob-gc" | "file-cache-gc" | "checkpoint-record-gc";

/** 任务 run 的进度回调（各任务按需实现，上报已完成的批数与清掉的条数）。 */
export type MaintenanceProgress = { readonly batch: number; readonly purged: number };

/** 任务 run 的运行上下文：单批预算（行数或会话数）由任务按语义消费，上下文不携带、不解释。 */
export type MaintenanceRunContext = {
    readonly batchBudget: number;
    readonly onProgress?: (progress: MaintenanceProgress) => Promise<void> | void;
};

/** 任务契约：幂等、可随时重入；`done` 为 false 表示预算内没跑完，需要再跑一轮。 */
export interface MaintenanceTask {
    readonly id: MaintenanceTaskId;
    run(ctx: MaintenanceRunContext): Promise<Result<{ done: boolean }, AppError>>;
}
