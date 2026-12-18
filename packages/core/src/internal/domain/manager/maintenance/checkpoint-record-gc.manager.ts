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

import { SqliteMessageCheckpointRepository } from "@/internal/domain/repository/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { MaintenanceTask } from "../../../infra/task-scheduler/maintenance-task.js";

/** checkpoint-record-gc 任务（原对象字面量补成类，对象装配「对象字面量补成类」口径，VersionCleanup 同款；由 bootstrap 装配点现造登记）。 */
export class CheckpointRecordGcTask implements MaintenanceTask {
    readonly id = "checkpoint-record-gc" as const;

    /** 事务入口（红线「管理器不碰连接」）：取仓储经内部行 repos。 */
    private get repos() { return CoreContainer.get("repositoryManager"); }

    async run(): Promise<Result<{ done: boolean }, AppError>> {
        const deleted = await this.repos.get(SqliteMessageCheckpointRepository).deleteRecordsNotReferenced();
        if (!deleted.ok) {
            return Result.err(deleted.error);
        }
        return Result.ok({ done: true });
    }
}
