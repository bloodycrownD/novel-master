/**
 * maintenance 域出口：内置任务组装 + 调度器再导出。
 *
 * 消费方（写入原语 / 锚点删除链 / bootstrap / db-maintenance）一律经本桶
 * import {@link Maintenance}；任务实现只被这里引用一次（registry 的 Map 在
 * 本模块加载时组装，任务实现可安全反向引用 Maintenance.schedule）。
 *
 * @module domain/maintenance
 */

import { Maintenance } from "./maintenance-registry.js";
import { BlobGcTask } from "./tasks/blob-gc.js";
import { CheckpointBackfillTask } from "./tasks/checkpoint-backfill.js";
import { CheckpointRecordGcTask } from "./tasks/checkpoint-record-gc.js";
import { FileCacheGcTask } from "./tasks/file-cache-gc.js";
import { PurgeDeletedTask } from "./tasks/purge-deleted.js";
import { VersionCleanupTask } from "./tasks/version-cleanup.js";

const BUILTIN_TASKS = [VersionCleanupTask, BlobGcTask, FileCacheGcTask, CheckpointRecordGcTask, CheckpointBackfillTask, PurgeDeletedTask] as const;

export { Maintenance };
export type { MaintenanceProgress, MaintenanceRunContext, MaintenanceTask, MaintenanceTaskId } from "./maintenance-registry.js";

/** nm-style: keep-local — 内置任务清单的组装收口；六任务各被本清单唯一引用，内联会把注册语句散成六行。 */
for (const task of BUILTIN_TASKS) {
    Maintenance.register(task);
}
