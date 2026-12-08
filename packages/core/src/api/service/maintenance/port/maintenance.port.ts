/**
 * 维护域服务端口（layer-exports-plan §3.1 根出口表 H1 §4-04/05）：数据库备份
 * 导入导出的对外协议边界，方法为 DatabaseBackupExport / ProviderTableSnapshotIo
 * 本体成员的逐字转调；provider 三表清除 / 保留口径不动。DbMaintenance 的
 * storageStats / runMaintenance / handleDbStats 随 §4-04 归位后并入本端口。
 *
 * @module api/service/maintenance/port/maintenance
 */

import type { Interrupt, Outcome } from "@/internal/errors/outcome.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import type { ExportDatabaseBackupDeps } from "@/internal/domain/manager/provider/export-database-backup.manager.js";
import type { ProviderTableSnapshot } from "@/internal/domain/repo/provider/provider-tables.js";
import type { DatabaseMaintenanceResult, StorageStats } from "@/internal/infra/db-maintenance/db-maintenance.port.js";

/** 数据类型随端口同居转出（§4-04 storageStats / runMaintenance 的出入参）。 */
export type { DatabaseMaintenanceResult, StorageStats };

/** 维护域服务（备份导出 checkpoint→copy→scrub 链、导入前快照与恢复、存储统计与数据清理）。 */
export interface MaintenanceService {
    /** 导出到指定路径（`DatabaseBackupExport.toPath` 转调；checkpoint→拷贝→清三表顺序与 Outcome 通道不变）。 */
    exportBackup(conn: TdbcConnection, destPath: string, deps: ExportDatabaseBackupDeps, checkpoint?: () => Interrupt | null): Promise<Outcome<void>>;
    /** 导入前读主库三表快照（`ProviderTableSnapshotIo.dump` 转调）。 */
    readProviderSnapshot(conn: TdbcConnection): Promise<ProviderTableSnapshot>;
    /** 将快照恢复进主库（`ProviderTableSnapshotIo.restore` 转调；事务边界不变，非法行沿 AppError(`DB_BACKUP_*`) 抛出，与本体一致）。 */
    importBackup(conn: TdbcConnection, snapshot: ProviderTableSnapshot): Promise<void>;
    /** 采样当前存储统计（`DbMaintenance.create(conn).getStorageStats()` 转调；三条 PRAGMA 无参数直读口径不变）。 */
    storageStats(conn: TdbcConnection): Promise<StorageStats>;
    /** 执行数据清理链（GC → checkpoint → VACUUM；VACUUM 事务外直调约束不动）。 */
    runMaintenance(conn: TdbcConnection): Promise<DatabaseMaintenanceResult>;
}
