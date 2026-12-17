/**
 * file-cache-gc：回收无引用的 `session_file_cache_blob` 行（§3.5 任务清单，来源
 * `DeferredFileCacheGc.run`）。
 *
 * 引用集 = `session_file_cache_entry` 全表（所有会话的引用行），不得缩成单会话
 * ——clearDomain/delete 只删本会话引用行，其他会话可能仍共享同一 blob。
 *
 * @module domain/manager/maintenance/file-cache-gc
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { SqliteSessionKkvRepository } from "@/internal/domain/repository/session-kkv/impl/sqlite-session-kkv.repository.js";
import type { MaintenanceTask } from "../../../infra/task-scheduler/maintenance-task.js";

/**
 * file-cache-gc 任务（原对象字面量补成类，对象装配「对象字面量补成类」口径，
 * VersionCleanup 同款；由 bootstrap 装配点现造登记）。事务入口（红线「管理器
 * 不碰连接」）：删除语句单点在 SqliteSessionKkvRepository.deleteOrphanBlobs，
 * 手动数据清理链（db-maintenance）与本任务调同一条。
 */
export class FileCacheGcTask implements MaintenanceTask {
    readonly id = "file-cache-gc" as const;

    private get repos() { return CoreContainer.get("repositoryManager"); }

    async run(): Promise<Result<{ done: boolean }, AppError>> {
        const removed = await this.repos.get(SqliteSessionKkvRepository).deleteOrphanBlobs();
        if (!removed.ok) {
            return Result.err(removed.error);
        }
        return Result.ok({ done: true });
    }
}
