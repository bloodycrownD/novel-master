/**
 * blob-gc：全库无引用 blob 回收（§3.5 任务清单，来源 `DeferredBlobGc.run`）。
 *
 * 引用集 = entry 当前内容 ∪ revision 内容哈希（ContentStore.gc 内部 NOT IN
 * 子查询算全库引用集，不得缩成局部）；提交后由写入原语统一安排或启动全跑。
 *
 * @module domain/manager/maintenance/blob-gc
 */

import { SqliteVfsContentStore } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-content-store.repository.js";
import type { MaintenanceTask } from "../../../infra/task-scheduler/maintenance-registry.js";

export const BlobGcTask: MaintenanceTask = {
    id: "blob-gc",
    async run({ conn }) {
        await new SqliteVfsContentStore(conn).gc();
        return { done: true };
    },
} as const;
