/**
 * 数据库维护端口契约（机制侧）。「缓存 GC → WAL checkpoint → VACUUM」
 * 维护编排本体在 `domain/manager/maintenance/db-maintenance.service`。
 *
 * @module infra/db-maintenance
 */

export type {
    DatabaseMaintenanceResult,
    DbMaintenanceService,
    StorageStats,
} from "./db-maintenance.port.js";
