/**
 * SQLite 连接级维护语句仓储（PRAGMA 统计 / WAL checkpoint / VACUUM）。
 *
 * 语句与取值逐字自 manager/maintenance/db-maintenance.manager.ts 搬入（事务入口
 * 红线「事务外直接用连接写 SQL 的，SQL 逐字挪成仓储方法」；db-maintenance 仓储域
 * 目录为本线主代理批准的越界动作——任务范围原只有 manager 四域，收口写进偏离清单）。
 *
 * @module domain/repo/db-maintenance/sqlite-db-maintenance.repository
 */

import type { StorageStats } from "@/internal/infra/db-maintenance/db-maintenance.port.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import type { DbMaintenanceRepository } from "../port/db-maintenance.port.js";

/**
 * 连接级维护语句仓储（构造收连接，经事务入口内部行 repos.get 按类现造）。
 */
export class SqliteDbMaintenanceRepository implements DbMaintenanceRepository {
    constructor(private readonly conn: TdbcConnection) {}

    /**
   * 采样当前存储统计。
   *
   * 三条 PRAGMA 均为无参数直读，照 `readSchemaBootVersion` 的
   * query 模式（PRAGMA 不能参数绑定，列为静态字符串无注入面）。
   */
    async readStorageStats(): Promise<StorageStats> {
        const pageCountRows = await this.conn.query<{ page_count: number }>("PRAGMA page_count");
        const pageSizeRows = await this.conn.query<{ page_size: number }>("PRAGMA page_size");
        const freelistRows = await this.conn.query<{ freelist_count: number }>("PRAGMA freelist_count");
        const pageCount = Number(pageCountRows[0]?.page_count ?? 0);
        const pageSize = Number(pageSizeRows[0]?.page_size ?? 0);
        const freelistPages = Number(freelistRows[0]?.freelist_count ?? 0);
        return {
            pageSize,
            pageCount,
            freelistPages,
            reclaimableBytes: freelistPages * pageSize,
        };
    }

    /**
   * 防御性 WAL checkpoint：WAL 模式下先把 -wal 日志并回主文件再
   * VACUUM；双端默认 DELETE journal 下为 no-op（照双端
   * checkpoint*Database 备份先例）。
   */
    async walCheckpointFull(): Promise<void> {
        await this.conn.execute("PRAGMA wal_checkpoint(FULL)");
    }

    /**
   * VACUUM：重建库文件，把 freelist 页归还文件系统。事务外
   * 直调 conn，不得包 transaction（SQLite 原生拒绝事务内
   * VACUUM，包 transaction 反而制造误用面），也不得与其它语句组合进
   * 批量执行。
   */
    async vacuum(): Promise<void> {
        await this.conn.execute("VACUUM");
    }
}
