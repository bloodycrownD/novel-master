/**
 * 维护域服务出口（`@novel-master/core/service/maintenance`）：数据库维护与
 * 备份导入导出（layer-exports-plan §3.1 根出口表 H1 §4-04/05）。Maintenance
 * 调度器已随删除事务 after-commit 钩子收回核心（H2 §4-03，apps 撤 schedulePurge
 * 注入），不再从出口转出——核心内部消费方一律走
 * `@/internal/domain/manager/maintenance` 桶。备份两件已归位（§4-05）：
 * DatabaseBackupExport / ProviderTableSnapshotIo → maintenance 登记表行（原
 * 出口单例 MaintenanceService 随「不许模块级导出实例」退役，apps 经
 * `@novel-master/core/registry` 的 `CoreServices.get("maintenanceService")` 调服务
 * 方法）；R10 起导入替换/回滚事务下沉 `importBackupToPath`，R11 起
 * 长任务入口内建 AGENT_BUSY 守卫与 `cancelBackup`/`cancelDbMaintenance` 取消成员。
 *
 * @module api/service/maintenance
 */

export type { StorageStats, DatabaseMaintenanceResult, DbImportOutcome, ImportDatabaseBackupDeps, ImportSourceValidation, LongTaskRunParams } from "./port/maintenance.port.js";
