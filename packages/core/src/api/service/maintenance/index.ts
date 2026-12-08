/**
 * 维护域服务出口（`@novel-master/core/service/maintenance`）：数据库维护与
 * 备份导入导出（layer-exports-plan §3.1 根出口表 H1 §4-04/05）。Maintenance
 * 调度器已随删除事务 after-commit 钩子收回核心（H2 §4-03，apps 撤 schedulePurge
 * 注入），不再从出口转出——核心内部消费方一律走
 * `@/internal/domain/manager/maintenance` 桶。备份两件已归位（§4-05）：
 * DatabaseBackupExport / ProviderTableSnapshotIo → MaintenanceService（apps 经
 * 服务方法调用）；DbMaintenance 经 port + impl 转调后本出口随之收窄（§4-04）。
 *
 * @module api/service/maintenance
 */

export type { StorageStats, DatabaseMaintenanceResult } from "./port/maintenance.port.js";
export { MaintenanceService } from "./impl/maintenance.service.js";
