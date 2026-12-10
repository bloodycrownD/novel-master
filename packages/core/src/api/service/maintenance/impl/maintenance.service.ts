/**
 * 维护域备份服务实现（layer-exports-plan §4-05 H1；R10/R11 后服务改类）：
 * 长任务入口（备份导出 / R10 导入整段事务 / 数据清理）逐方法转调
 * {@link MaintenanceLongTasks}（守卫与取消 scope 住管理器），快照读写与存储
 * 统计逐字转调本体成员——端口协议边界，不是单行转手 wrapper。
 *
 * @module api/service/maintenance/impl/maintenance
 */

import { agentActivityService } from "@/api/service/agent/index.js";
import { ProviderTableSnapshotIo } from "@/internal/domain/repo/provider/provider-table-snapshot.js";
import type { ProviderTableSnapshot } from "@/api/model/backup/provider-tables.js";
import type { DatabaseMaintenanceResult, StorageStats } from "@/internal/infra/db-maintenance/db-maintenance.port.js";
import { DbMaintenance } from "@/internal/domain/manager/maintenance/db-maintenance.manager.js";
import { MaintenanceLongTasks } from "@/internal/domain/manager/maintenance/maintenance-long-tasks.manager.js";
import { AgentActivityTracker } from "@/internal/domain/manager/agent/agent-activity-tracker.manager.js";
import { AbortRegistry } from "@/internal/domain/component/abort/abort-registry.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import type { ExportDatabaseBackupDeps } from "@/internal/domain/manager/provider/export-database-backup.manager.js";
import type { DbImportOutcome, ImportDatabaseBackupDeps, ImportSourceValidation } from "@/internal/domain/manager/maintenance/import-database-backup.manager.js";
import type { LongTaskRunParams } from "@/internal/domain/manager/maintenance/maintenance-long-tasks.manager.js";
import type { MaintenanceService as MaintenanceServicePort } from "../port/maintenance.port.js";

/** 维护域服务（备份导出 / 导入事务 / 存储统计 / 数据清理 + 取消成员）。 */
export class DefaultMaintenanceService implements MaintenanceServicePort {
    /** nm-style: keep-local — tasks 持 tracker+registry 进程级单例状态（守卫与取消成员共享同一份引用计数与登记表），服务进程级单例语义（红线 R7）。 */
    private readonly tasks: MaintenanceLongTasks;

    /** tracker 注入核心 `agentActivityService` 同一实例（R11：守卫经注入 tracker，服务不调服务）；取消登记表核心内部自持（两端不再持有）。 */
    constructor(tracker: AgentActivityTracker = agentActivityService, registry: AbortRegistry = new AbortRegistry()) {
        this.tasks = new MaintenanceLongTasks(tracker, registry);
    }

    exportBackup(conn: TdbcConnection, destPath: string, deps: ExportDatabaseBackupDeps, opts?: LongTaskRunParams): Promise<Outcome<void>> {
        return this.tasks.exportBackup(conn, destPath, deps, opts);
    }

    readProviderSnapshot(conn: TdbcConnection): Promise<ProviderTableSnapshot> {
        return ProviderTableSnapshotIo.dump(conn);
    }

    importBackup(conn: TdbcConnection, snapshot: ProviderTableSnapshot): Promise<void> {
        return ProviderTableSnapshotIo.restore(conn, snapshot);
    }

    importBackupToPath(params: { srcPath: string; deps: ImportDatabaseBackupDeps; validate?: ImportSourceValidation } & LongTaskRunParams): Promise<Outcome<DbImportOutcome>> {
        return this.tasks.importBackupToPath(params);
    }

    storageStats(conn: TdbcConnection): Promise<StorageStats> {
        return DbMaintenance.create(conn).getStorageStats();
    }

    runMaintenance(conn: TdbcConnection, opts?: LongTaskRunParams): Promise<Outcome<DatabaseMaintenanceResult>> {
        return this.tasks.runMaintenance(conn, opts);
    }

    cancelBackup(runId: string): void {
        this.tasks.cancelBackup(runId);
    }

    cancelDbMaintenance(runId: string): void {
        this.tasks.cancelDbMaintenance(runId);
    }
}

/** 维护域服务单例（进程级；导出名不变，两端调用形状零改动）。 */
export const MaintenanceService: MaintenanceServicePort = new DefaultMaintenanceService();
