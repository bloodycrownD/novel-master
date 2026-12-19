/**
 * blob-gc：全库无引用 blob 回收（§3.5 任务清单，来源 `DeferredBlobGc.run`）。
 *
 * 引用集 = entry 当前内容 ∪ revision 内容哈希（ContentStore.gc 内部 NOT IN
 * 子查询算全库引用集，不得缩成局部）；提交后由写入原语统一安排或启动全跑。
 *
 * @module domain/manager/maintenance/blob-gc
 */

import { SqliteVfsContentRepository } from "@/internal/domain/repository/vfs/impl/sqlite-vfs-content.repository.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { MaintenanceTask } from "../../../infra/task-scheduler/maintenance-task.js";

/** blob-gc 任务（原对象字面量补成类，对象装配「对象字面量补成类」口径，VersionCleanup 同款；由 bootstrap 装配点现造登记）。 */
export class BlobGcTask implements MaintenanceTask {
    readonly id = "blob-gc" as const;

    /** 事务入口（红线「管理器不碰连接」）：取仓储经内部行 repos。 */
    private get repos() { return CoreContainer.get("repositoryManager"); }

    async run(): Promise<Result<{ done: boolean }, AppError>> {
        const collected = await this.repos.get(SqliteVfsContentRepository).deleteUnreferenced();
        if (!collected.ok) {
            return Result.err(collected.error);
        }
        return Result.ok({ done: true });
    }
}
