/**
 * 数据库维护（数据清理）：存储统计与 VACUUM 维护链路。
 *
 * 两个谓词驱动的后台搬运任务——存量 blob 形态归一（`nm-blob-binary`）与
 * VFS 非 head 历史版本混合打包（`nm-vfs-pack`）——已随第七轮退役（v1.5.41
 * 同批：真实库前置确认门均已过，两表 content_hash 全为 64 位 hex 明文键、
 * 打包零候选水位已置且零失败）。pack 读路径已随统一路径重做退役，历史格式
 * 解码只剩迁移体 `vfs-unified-path-v1` 的 `legacy-pack-codec`。
 *
 * @module infra/db-maintenance
 */

export {
    DbMaintenance,
} from "./impl/db-maintenance.service.js";
export type {
    DatabaseMaintenanceResult,
    DbMaintenanceService,
    StorageStats,
} from "./db-maintenance.port.js";
