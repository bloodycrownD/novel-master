/**
 * 维护仓储的契约：core 维护服务（@novel-master/core/service/maintenance）的手机端
 * 触点——备份导出、导入整段事务（R10）、存储统计、数据清理、备份任务取消（R11）。
 * 平台注入点（blobFs / MobileDb / 路径解析 / 驱动注册）在仓储构造时固定，方法只收
 * 业务参数（spec §3.2 仓储行 maintenanceRepo，R10/R11 改道通道）。实现见
 * ../impl/maintenance.repository.ts。
 */
import type {Outcome} from '@novel-master/core/common';
import type {DatabaseMaintenanceResult, DbImportOutcome, ImportSourceValidation, LongTaskRunParams, StorageStats} from '@novel-master/core/service/maintenance';
import type {TdbcConnection} from '@novel-master/core/driver/tdbc';
import type {FileIoPort} from '@/lib/repository/file-io/port/file-io.port';

export interface MaintenanceRepoDeps {
    readonly fileIoRepo: FileIoPort;
}

export interface MaintenanceRepo {
    /** 导出到指定路径（checkpoint → 拷贝 → 清服务商三表）；注入结构与核心 ExportDatabaseBackupDeps 逐字段同构（该类型不在核心桶转出面），在仓储内固定。 */
    exportBackup(conn: TdbcConnection, destPath: string, opts?: LongTaskRunParams): Promise<Outcome<void>>;
    /** 导入整段事务（校验 → 关连接 → 替换 → 恢复三表 → 失败分流）；平台注入点在仓储内固定，runParams 只承载 runId/cancel 数据参数。 */
    importBackupToPath(params: {srcPath: string; validate?: ImportSourceValidation} & LongTaskRunParams): Promise<Outcome<DbImportOutcome>>;
    /** 采样存储统计（三条 PRAGMA 无参数直读）。 */
    storageStats(conn: TdbcConnection): Promise<StorageStats>;
    /** 数据清理链（缓存 GC → checkpoint → VACUUM）。 */
    runMaintenance(conn: TdbcConnection, opts?: LongTaskRunParams): Promise<Outcome<DatabaseMaintenanceResult>>;
    /** 取消在途的备份导出 / 导入（核心登记键 backup(runId)，与服务的 BACKUP_RUN_ID 配对）。 */
    cancelBackup(runId: string): void;
}
