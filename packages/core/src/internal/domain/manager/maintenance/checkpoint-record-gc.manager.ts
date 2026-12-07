/**
 * checkpoint-record-gc：删除无锚点引用的 `checkpoint_record` 行（§3.5 任务清单，
 * 紧凑记录的孤儿回收）。
 *
 * 与 version-cleanup 相互独立、无先后依赖（record 孤儿只是空间占用，不影响版本
 * 清理判定——引用集只算存活锚点，孤儿 record 本就不保护任何版本）。删除语句
 * 自包含（NOT IN 存活锚点 DISTINCT record_hash，走 mapper 的
 * deleteRecordsNotReferenced）。
 *
 * @module domain/manager/maintenance/checkpoint-record-gc
 */

import { SqliteMessageCheckpointRepository } from "@/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import type { MaintenanceTask } from "../../../infra/task-scheduler/maintenance-registry.js";

export const CheckpointRecordGcTask: MaintenanceTask = {
    id: "checkpoint-record-gc",
    async run({ conn }) {
        await new SqliteMessageCheckpointRepository(conn).deleteRecordsNotReferenced();
        return { done: true };
    },
} as const;
