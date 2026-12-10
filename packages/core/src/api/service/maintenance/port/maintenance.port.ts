/**
 * 维护域服务端口（layer-exports-plan §3.1 根出口表 H1 §4-04/05）：数据库备份
 * 导入导出、存储统计与数据清理的对外协议边界；方法为管理器本体的逐字转调
 * （R10/R11 后长任务编排住 maintenance 管理器，服务逐方法转调）。
 * provider 三表清除 / 保留口径不动。
 *
 * @module api/service/maintenance/port/maintenance
 */

import type { Outcome } from "@/api/common/errors/outcome.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import type { ExportDatabaseBackupDeps } from "@/internal/domain/manager/provider/export-database-backup.manager.js";
import type { DbImportOutcome, ImportDatabaseBackupDeps, ImportSourceValidation } from "@/internal/domain/manager/maintenance/import-database-backup.manager.js";
import type { LongTaskRunParams } from "@/internal/domain/manager/maintenance/maintenance-long-tasks.manager.js";
import type { ProviderTableSnapshot } from "@/api/model/backup/provider-tables.js";
import type { DatabaseMaintenanceResult, StorageStats } from "@/internal/infra/db-maintenance/db-maintenance.port.js";

/** 数据类型随端口同居转出（§4-04 storageStats / runMaintenance 的出入参 + R10 导入结果）。 */
export type { DatabaseMaintenanceResult, StorageStats, DbImportOutcome, ImportDatabaseBackupDeps, ImportSourceValidation, LongTaskRunParams };

/** 维护域服务（备份导出 checkpoint→copy→scrub 链、R10 导入整段事务、存储统计与数据清理；长任务入口内建 AGENT_BUSY 守卫与取消 scope，R11）。 */
export interface MaintenanceService {
    /** 导出到指定路径（`DatabaseBackupExport.toPath` 委托；checkpoint→拷贝→清三表顺序与 Outcome 通道不变；Agent 运行中沿 failed 返回 `AGENT_BUSY`）。 */
    exportBackup(conn: TdbcConnection, destPath: string, deps: ExportDatabaseBackupDeps, opts?: LongTaskRunParams): Promise<Outcome<void>>;
    /** 导入前读主库三表快照（`ProviderTableSnapshotIo.dump` 转调）。 */
    readProviderSnapshot(conn: TdbcConnection): Promise<ProviderTableSnapshot>;
    /** 将快照恢复进主库（`ProviderTableSnapshotIo.restore` 转调；事务边界不变，非法行沿 AppError(`DB_BACKUP_*`) 抛出，与本体一致）。 */
    importBackup(conn: TdbcConnection, snapshot: ProviderTableSnapshot): Promise<void>;
    /**
     * 从本地快照文件导入数据库（R10 整段事务：校验 → 读快照 → 关连接 → bak 副本 →
     * 替换 → 清 `-wal`/`-shm` → 短连接恢复三表 → 失败分流；平台差异经
     * `deps` 注入端口）。取消只落在入口检查点；成功 `databaseReplaced === true`
     * 或失败键为 `DB_BACKUP_REPLACE_INCOMPLETE` / `DB_BACKUP_IMPORT_FAILED` 时
     * 调用方持有的 runtime/conn 已作废，必须先重建再用。
     */
    importBackupToPath(params: { srcPath: string; deps: ImportDatabaseBackupDeps; validate?: ImportSourceValidation } & LongTaskRunParams): Promise<Outcome<DbImportOutcome>>;
    /** 采样当前存储统计（`DbMaintenance.create(conn).getStorageStats()` 转调；三条 PRAGMA 无参数直读口径不变）。 */
    storageStats(conn: TdbcConnection): Promise<StorageStats>;
    /** 执行数据清理链（GC → checkpoint → VACUUM；VACUUM 事务外直调约束不动；Agent 运行中沿 failed 返回 `AGENT_BUSY`，取消只落在入口检查点）。 */
    runMaintenance(conn: TdbcConnection, opts?: LongTaskRunParams): Promise<Outcome<DatabaseMaintenanceResult>>;
    /** 取消在途的备份导出 / 导入（kind `backup`；对未登记 runId 静默 no-op）。 */
    cancelBackup(runId: string): void;
    /** 取消在途的数据清理（kind `dbmaint`；对未登记 runId 静默 no-op）。 */
    cancelDbMaintenance(runId: string): void;
}
