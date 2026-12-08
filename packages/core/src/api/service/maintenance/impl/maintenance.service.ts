/**
 * 维护域备份服务实现（layer-exports-plan §4-05 H1）：方法体为
 * DatabaseBackupExport / ProviderTableSnapshotIo 本体成员的逐字转调（参数
 * 原样、事务边界、错误码与三表清除 / 保留口径不变）——端口协议边界，不是
 * 单行转手 wrapper。
 *
 * @module api/service/maintenance/impl/maintenance
 */

import { DatabaseBackupExport } from "@/internal/domain/manager/provider/export-database-backup.manager.js";
import type { ExportDatabaseBackupDeps } from "@/internal/domain/manager/provider/export-database-backup.manager.js";
import { ProviderTableSnapshotIo } from "@/internal/domain/repo/provider/provider-table-snapshot.js";
import type { ProviderTableSnapshot } from "@/internal/domain/repo/provider/provider-tables.js";
import type { DatabaseMaintenanceResult, StorageStats } from "@/internal/infra/db-maintenance/db-maintenance.port.js";
import { DbMaintenance } from "@/internal/domain/manager/maintenance/db-maintenance.manager.js";
import type { Interrupt, Outcome } from "@/internal/errors/outcome.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import type { MaintenanceService as MaintenanceServicePort } from "../port/maintenance.port.js";

export const MaintenanceService = {
    exportBackup(conn: TdbcConnection, destPath: string, deps: ExportDatabaseBackupDeps, checkpoint?: () => Interrupt | null): Promise<Outcome<void>> {
        return DatabaseBackupExport.toPath(conn, destPath, deps, checkpoint);
    },

    readProviderSnapshot(conn: TdbcConnection): Promise<ProviderTableSnapshot> {
        return ProviderTableSnapshotIo.dump(conn);
    },

    importBackup(conn: TdbcConnection, snapshot: ProviderTableSnapshot): Promise<void> {
        return ProviderTableSnapshotIo.restore(conn, snapshot);
    },

    storageStats(conn: TdbcConnection): Promise<StorageStats> {
        return DbMaintenance.create(conn).getStorageStats();
    },

    runMaintenance(conn: TdbcConnection): Promise<DatabaseMaintenanceResult> {
        return DbMaintenance.create(conn).runDatabaseMaintenance();
    },
} as const satisfies MaintenanceServicePort;
