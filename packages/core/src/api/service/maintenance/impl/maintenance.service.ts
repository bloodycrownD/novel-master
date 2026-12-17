/**
 * 维护域备份服务实现（layer-exports-plan §4-05 H1；R10/R11 后服务改类）：
 * 长任务入口（备份导出 / R10 导入整段事务 / 数据清理）逐方法转调
 * {@link MaintenanceLongTasks}（守卫与取消 scope 住管理器），快照读写与存储
 * 统计逐字转调本体成员——端口协议边界，不是单行转手 wrapper。
 *
 * @module api/service/maintenance/impl/maintenance
 */

import type { DatabaseMaintenanceResult, StorageStats } from "@/internal/infra/db-maintenance/db-maintenance.port.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import type { ExportDatabaseBackupDeps } from "@/internal/domain/manager/maintenance/export-database-backup.manager.js";
import type { DbImportOutcome, ImportDatabaseBackupDeps, ImportSourceValidation } from "@/internal/domain/manager/maintenance/import-database-backup.manager.js";
import type { LongTaskRunParams } from "@/internal/domain/manager/maintenance/maintenance-long-tasks.manager.js";
import type { MaintenanceService as MaintenanceServicePort } from "../port/maintenance.port.js";

/** 维护域服务（备份导出 / 导入事务 / 存储统计 / 数据清理 + 取消成员；登记表常驻行 `maintenance`）。 */
export class DefaultMaintenanceService implements MaintenanceServicePort {
    /** 长任务族（备份导入 / 回填 / 各 GC 编排；守卫与取消成员共享 registry，住内部行 maintenanceLongTasks——两行都在 CORE_STICKY_KEYS 常驻名单，行间取与原进程级单例一致）。 */
    private get tasks() { return CoreContainer.get("maintenanceLongTasks"); }

    exportBackup(destPath: string, deps: ExportDatabaseBackupDeps, opts?: LongTaskRunParams): Promise<Outcome<void>> {
        return this.tasks.exportBackup(destPath, deps, opts);
    }

    importBackupToPath(params: { srcPath: string; deps: ImportDatabaseBackupDeps; validate?: ImportSourceValidation } & LongTaskRunParams): Promise<Outcome<DbImportOutcome>> {
        return this.tasks.importBackupToPath(params);
    }

    storageStats(): Promise<Result<StorageStats, AppError>> {
        return CoreContainer.get("dbMaintenance").getStorageStats();
    }

    runMaintenance(opts?: LongTaskRunParams): Promise<Outcome<DatabaseMaintenanceResult>> {
        return this.tasks.runMaintenance(opts);
    }

    cancelBackup(runId: string): void {
        this.tasks.cancelBackup(runId);
    }

    cancelDbMaintenance(runId: string): void {
        this.tasks.cancelDbMaintenance(runId);
    }
}
