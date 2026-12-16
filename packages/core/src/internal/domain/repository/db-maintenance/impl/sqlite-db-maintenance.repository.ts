/**
 * SQLite 连接级维护语句仓储（PRAGMA 统计 / WAL checkpoint / VACUUM）。
 *
 * 三条 PRAGMA 与 VACUUM 不带绑定参数，经模板以空参数原样下发；已软删估算的四条
 * 聚合 SELECT 住 resources/sql/mapper/db-maintenance.mapper.xml（口径注释随 SQL），
 * 仓储 import 生成物 DbMaintenanceSql 执行。
 *
 * @module domain/repo/db-maintenance/sqlite-db-maintenance.repository
 */

import type { StorageStats } from "@/internal/infra/db-maintenance/db-maintenance.port.js";
import type { DbMaintenancePort } from "../port/db-maintenance.port.js";
import { DbMaintenanceSql } from "@/internal/generated/sql/db-maintenance/db_maintenance.mapper.generated.js";
import { BaseRepository } from "../../common/base.repository.js";

/**
 * 连接级维护语句仓储（继承 BaseRepository，由仓储管理器按当前连接现造）。
 */
export class SqliteDbMaintenanceRepository extends BaseRepository implements DbMaintenancePort {
    /**
   * 采样当前存储统计。
   *
   * 三条 PRAGMA 均为无参数直读，经模板原样下发（列为静态字符串无注入面）；
   * 已软删估算经 readSoftDeletedBytes 聚合（口径见 db-maintenance.mapper.xml）。
   */
    async readStorageStats(): Promise<StorageStats> {
        const pageCountRows = await this.tdbcTemplate.query<{ page_count: number }>("PRAGMA page_count", {});
        const pageSizeRows = await this.tdbcTemplate.query<{ page_size: number }>("PRAGMA page_size", {});
        const freelistRows = await this.tdbcTemplate.query<{ freelist_count: number }>("PRAGMA freelist_count", {});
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
        const rows = await this.tdbcTemplate.query<{ n: number }>(DbMaintenanceSql.softDeletedMessageBytes, {});
        return Number(rows[0]?.n ?? 0);
    }

    private async softDeletedBlobBytes(): Promise<number> {
        const rows = await this.tdbcTemplate.query<{ n: number }>(DbMaintenanceSql.softDeletedBlobBytes, {});
        return Number(rows[0]?.n ?? 0);
    }

    private async softDeletedFileCacheBytes(): Promise<number> {
        const rows = await this.tdbcTemplate.query<{ n: number }>(DbMaintenanceSql.softDeletedFileCacheBytes, {});
        return Number(rows[0]?.n ?? 0);
    }

    private async softDeletedKkvBytes(): Promise<number> {
        const rows = await this.tdbcTemplate.query<{ n: number }>(DbMaintenanceSql.softDeletedKkvBytes, {});
        return Number(rows[0]?.n ?? 0);
    }

    /**
   * 防御性 WAL checkpoint：WAL 模式下先把 -wal 日志并回主文件再
   * VACUUM；双端默认 DELETE journal 下为 no-op（照双端
   * checkpoint*Database 备份先例）。
   */
    async walCheckpointFull(): Promise<void> {
        await this.tdbcTemplate.execute("PRAGMA wal_checkpoint(FULL)", {});
    }

    /**
   * VACUUM：重建库文件，把 freelist 页归还文件系统。事务外
   * 经模板直调连接，不得包 transaction（SQLite 原生拒绝事务内
   * VACUUM，包 transaction 反而制造误用面），也不得与其它语句组合进
   * 批量执行。
   */
    async vacuum(): Promise<void> {
        await this.tdbcTemplate.execute("VACUUM", {});
    }
}
