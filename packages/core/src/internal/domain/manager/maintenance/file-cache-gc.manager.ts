/**
 * file-cache-gc：回收无引用的 `session_file_cache_blob` 行（§3.5 任务清单，来源
 * `DeferredFileCacheGc.run`）。
 *
 * 引用集 = `session_file_cache_entry` 全表（所有会话的引用行），不得缩成单会话
 * ——clearDomain/delete 只删本会话引用行，其他会话可能仍共享同一 blob。
 *
 * @module domain/manager/maintenance/file-cache-gc
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { SqlTemplateParser } from "@/internal/infra/sql-template/index.js";
import { FileCacheSql } from "@/internal/generated/sql/session-kkv/file_cache.mapper.generated.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/template-helper.js";
import type { MaintenanceRunContext, MaintenanceTask } from "../../../infra/task-scheduler/maintenance-registry.js";

/** file-cache-gc 任务（原对象字面量补成类，对象装配「对象字面量补成类」口径，VersionCleanupTask 同款；由 bootstrap 装配点现造登记）。 */
export class FileCacheGcTask implements MaintenanceTask {
    readonly id = "file-cache-gc" as const;

    async run({ conn }: MaintenanceRunContext): Promise<{ done: boolean }> {
        await this.deleteOrphanBlobs(conn);
        return { done: true };
    }

    /** 手动数据清理链（db-maintenance）与本任务共用的删除语句单点。 */
    async deleteOrphanBlobs(conn: TdbcConnection): Promise<number> {
        const parser = new SqlTemplateParser();
        const result = await TdbcTemplate.execute(conn, parser, FileCacheSql.deleteOrphanBlobs, {});
        return result.changes;
    }
}
