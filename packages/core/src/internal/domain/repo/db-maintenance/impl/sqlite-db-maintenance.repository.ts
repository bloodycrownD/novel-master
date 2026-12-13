/**
 * SQLite 连接级维护语句仓储（PRAGMA 统计 / WAL checkpoint / VACUUM）。
 *
 * 语句与取值逐字自 manager/maintenance/db-maintenance.manager.ts 搬入（事务入口
 * 红线「事务外直接用连接写 SQL 的，SQL 逐字挪成仓储方法」；db-maintenance 仓储域
 * 目录为本线主代理批准的越界动作——任务范围原只有 manager 四域，收口写进偏离清单）。
 * 三条 PRAGMA 与 VACUUM 不能参数绑定 / 非查询形态，保持连接直读的既有例外；
 * 已软删估算的四条聚合 SELECT 住 resources/sql/mapper/db-maintenance.mapper.xml
 * （口径注释随 SQL），仓储 import 生成物 DbMaintenanceSql 执行。
 *
 * @module domain/repo/db-maintenance/sqlite-db-maintenance.repository
 */

import type { StorageStats } from "@/internal/infra/db-maintenance/db-maintenance.port.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import type { DbMaintenanceRepository } from "../port/db-maintenance.port.js";
import { DbMaintenanceSql } from "@/internal/generated/sql/db-maintenance/db_maintenance.mapper.generated.js";

/**
 * 连接级维护语句仓储（构造收连接，经事务入口内部行 repos.get 按类现造）。
 */
export class SqliteDbMaintenanceRepository implements DbMaintenanceRepository {
    constructor(private readonly conn: TdbcConnection) {}

    /**
   * 采样当前存储统计。
   *
   * 三条 PRAGMA 均为无参数直读，照 `readSchemaBootVersion` 的
   * query 模式（PRAGMA 不能参数绑定，列为静态字符串无注入面）；
   * 已软删估算经 readSoftDeletedBytes 聚合（口径见 db-maintenance.mapper.xml）。
   */
    async readStorageStats(): Promise<StorageStats> {
        const pageCountRows = await this.conn.query<{ page_count: number }>("PRAGMA page_count");
        const pageSizeRows = await this.conn.query<{ page_size: number }>("PRAGMA page_size");
        const freelistRows = await this.conn.query<{ freelist_count: number }>("PRAGMA freelist_count");
        const pageCount = Number(pageCountRows[0]?.page_count ?? 0);
        const pageSize = Number(pageSizeRows[0]?.page_size ?? 0);
        const freelistPages = Number(freelistRows[0]?.freelist_count ?? 0);
        const softDeletedBytes = await this.readSoftDeletedBytes();
        return {
            pageSize,
            pageCount,
            freelistPages,
            softDeletedBytes,
            reclaimableBytes: freelistPages * pageSize + softDeletedBytes,
        };
    }

    /**
   * 已软删数据的估算字节：DbMaintenanceSql 四条聚合逐条执行（语句 id 与下列
   * 私有读方法同名，口径注释住 db-maintenance.mapper.xml）后累加（无参数、
   * 全静态 SQL，无注入面）。
   */
    async readSoftDeletedBytes(): Promise<number> {
        const messageBytes = await this.softDeletedMessageBytes();
        const blobBytes = await this.softDeletedBlobBytes();
        const fileCacheBytes = await this.softDeletedFileCacheBytes();
        const kkvBytes = await this.softDeletedKkvBytes();
        return messageBytes + blobBytes + fileCacheBytes + kkvBytes;
    }

    private async softDeletedMessageBytes(): Promise<number> {
        const rows = await this.conn.query<{ n: number }>(DbMaintenanceSql.softDeletedMessageBytes);
        return Number(rows[0]?.n ?? 0);
    }

    private async softDeletedBlobBytes(): Promise<number> {
        const rows = await this.conn.query<{ n: number }>(DbMaintenanceSql.softDeletedBlobBytes);
        return Number(rows[0]?.n ?? 0);
    }

    private async softDeletedFileCacheBytes(): Promise<number> {
        const rows = await this.conn.query<{ n: number }>(DbMaintenanceSql.softDeletedFileCacheBytes);
        return Number(rows[0]?.n ?? 0);
    }

    private async softDeletedKkvBytes(): Promise<number> {
        const rows = await this.conn.query<{ n: number }>(DbMaintenanceSql.softDeletedKkvBytes);
        return Number(rows[0]?.n ?? 0);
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
