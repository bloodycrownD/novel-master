/**
 * SQLite 连接级维护语句仓储（PRAGMA 统计 / WAL checkpoint / VACUUM）。
 *
 * 三条 PRAGMA 与 VACUUM 不带绑定参数，经模板以空参数原样下发；已软删估算的四条
 * 聚合 SELECT 住 resources/sql/mapper/db-maintenance.mapper.xml（口径注释随 SQL），
 * 仓储 import 生成物 DbMaintenanceSql 执行。
 *
 * @module domain/repo/db-maintenance/sqlite-db-maintenance.repository
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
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
    async readStorageStats(): Promise<Result<StorageStats, AppError>> {
        const pageCountRows = await this.tdbcTemplate.query<{ page_count: number }>("PRAGMA page_count", {});
        const pageSizeRows = await this.tdbcTemplate.query<{ page_size: number }>("PRAGMA page_size", {});
        const freelistRows = await this.tdbcTemplate.query<{ freelist_count: number }>("PRAGMA freelist_count", {});
        const pageCount = Number(pageCountRows[0]?.page_count ?? 0);
        const pageSize = Number(pageSizeRows[0]?.page_size ?? 0);
        const freelistPages = Number(freelistRows[0]?.freelist_count ?? 0);
        const softDeletedBytes = await this.readSoftDeletedBytes();
        if (!softDeletedBytes.ok) {
            return Result.err(softDeletedBytes.error);
        }
        return Result.ok({
            pageSize,
            pageCount,
            freelistPages,
            softDeletedBytes: softDeletedBytes.value,
            reclaimableBytes: freelistPages * pageSize + softDeletedBytes.value,
        });
    }

    /**
   * 已软删数据的估算字节：DbMaintenanceSql 四条聚合逐条执行（语句 id 与下列
   * 私有读方法同名，口径注释住 db-maintenance.mapper.xml）后累加（无参数、
   * 全静态 SQL，无注入面）。
   */
    async readSoftDeletedBytes(): Promise<Result<number, AppError>> {
        const messageBytes = await this.softDeletedMessageBytes();
        if (!messageBytes.ok) {
            return Result.err(messageBytes.error);
        }
        const blobBytes = await this.softDeletedBlobBytes();
        if (!blobBytes.ok) {
            return Result.err(blobBytes.error);
        }
        const fileCacheBytes = await this.softDeletedFileCacheBytes();
        if (!fileCacheBytes.ok) {
            return Result.err(fileCacheBytes.error);
        }
        const kkvBytes = await this.softDeletedKkvBytes();
        if (!kkvBytes.ok) {
            return Result.err(kkvBytes.error);
        }
        return Result.ok(messageBytes.value + blobBytes.value + fileCacheBytes.value + kkvBytes.value);
    }

    private async softDeletedMessageBytes(): Promise<Result<number, AppError>> {
        const rows = await this.tdbcTemplate.query<{ n: number }>(DbMaintenanceSql.softDeletedMessageBytes, {});
        return Result.ok(Number(rows[0]?.n ?? 0));
    }

    private async softDeletedBlobBytes(): Promise<Result<number, AppError>> {
        const rows = await this.tdbcTemplate.query<{ n: number }>(DbMaintenanceSql.softDeletedBlobBytes, {});
        return Result.ok(Number(rows[0]?.n ?? 0));
    }

    private async softDeletedFileCacheBytes(): Promise<Result<number, AppError>> {
        const rows = await this.tdbcTemplate.query<{ n: number }>(DbMaintenanceSql.softDeletedFileCacheBytes, {});
        return Result.ok(Number(rows[0]?.n ?? 0));
    }

    private async softDeletedKkvBytes(): Promise<Result<number, AppError>> {
        const rows = await this.tdbcTemplate.query<{ n: number }>(DbMaintenanceSql.softDeletedKkvBytes, {});
        return Result.ok(Number(rows[0]?.n ?? 0));
    }

    /**
   * 防御性 WAL checkpoint：WAL 模式下先把 -wal 日志并回主文件再
   * VACUUM；双端默认 DELETE journal 下为 no-op（照双端
   * checkpoint*Database 备份先例）。
   */
    async walCheckpointFull(): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute("PRAGMA wal_checkpoint(FULL)", {});
        return Result.ok(undefined);
    }

    /**
   * VACUUM：重建库文件，把 freelist 页归还文件系统。事务外
   * 经模板直调连接，不得包 transaction（SQLite 原生拒绝事务内
   * VACUUM，包 transaction 反而制造误用面），也不得与其它语句组合进
   * 批量执行。
   */
    async vacuum(): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute("VACUUM", {});
        return Result.ok(undefined);
    }
}
