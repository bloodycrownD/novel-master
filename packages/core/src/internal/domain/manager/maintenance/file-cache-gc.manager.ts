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
import type { MaintenanceTask } from "../../../infra/task-scheduler/maintenance-registry.js";

export const FileCacheGcTask: MaintenanceTask & { readonly deleteOrphanBlobs: (conn: TdbcConnection) => Promise<number> } = {
    id: "file-cache-gc",
    async run({ conn }) {
        await FileCacheGcTask.deleteOrphanBlobs(conn);
        return { done: true };
    },

    /** 手动数据清理链（db-maintenance）与本任务共用的删除语句单点。 */
    async deleteOrphanBlobs(conn: TdbcConnection): Promise<number> {
        const parser = new SqlTemplateParser();
        const result = await TdbcTemplate.execute(conn, parser, FileCacheSql.deleteOrphanBlobs, {});
        return result.changes;
    },
} as const;
