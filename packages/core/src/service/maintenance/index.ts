/**
 * maintenance 任务装配（变更点 3：装配点在 service）。
 *
 * 内置任务清单在本模块加载时组装注册：五个静态任务直接进册；
 * version-cleanup 的保留上限读取口（读偏好 + VfsVersionRetention.parse
 * 统一口径，缺省/非法回落 20）由本装配点注入，run 时每次现读——设置改动
 * 当轮生效（T-GC2）。
 *
 * 消费方（bootstrap / 根 barrel）import 本模块即完成注册，随后照常调
 * {@link Maintenance.runAllAtStartup} / {@link Maintenance.schedule}。
 *
 * @module service/maintenance
 */

import { Maintenance } from "@/domain/manager/maintenance/index.js";
import { BlobGcTask } from "@/domain/manager/maintenance/blob-gc.js";
import { CheckpointBackfillTask } from "@/domain/manager/maintenance/checkpoint-backfill.js";
import { CheckpointRecordGcTask } from "@/domain/manager/maintenance/checkpoint-record-gc.js";
import { FileCacheGcTask } from "@/domain/manager/maintenance/file-cache-gc.js";
import { PurgeDeletedTask } from "@/domain/manager/maintenance/purge-deleted.js";
import { createVersionCleanupTask } from "@/domain/manager/maintenance/version-cleanup.js";
import { createPersistentPreferences } from "@/service/persistent-preferences/create-persistent-preferences.js";
import { PREF_KEY_VFS_VERSION_RETENTION_LIMIT, VfsVersionRetention } from "@/service/persistent-preferences/impl/preference-keys.js";

/** nm-style: keep-local — 内置任务清单的组装收口；注册副作用与读取口注入同居一处，拆开会把「装了哪些任务」的视图劈成两半。 */
Maintenance.register(createVersionCleanupTask(async (conn) => {
    const rawLimit = await createPersistentPreferences(conn).getPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT);
    return VfsVersionRetention.parse(rawLimit.ok ? rawLimit.value : undefined);
}));
for (const task of [BlobGcTask, FileCacheGcTask, CheckpointRecordGcTask, CheckpointBackfillTask, PurgeDeletedTask] as const) {
    Maintenance.register(task);
}

export { Maintenance };
export type { MaintenanceProgress, MaintenanceRunContext, MaintenanceTask, MaintenanceTaskId } from "@/domain/manager/maintenance/index.js";
