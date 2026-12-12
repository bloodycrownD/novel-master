/**
 * 数据库维护仓储 port（连接级管理语句：PRAGMA 统计 / WAL checkpoint / VACUUM）。
 *
 * @module domain/repo/db-maintenance/db-maintenance.port
 */

import type { StorageStats } from "@/internal/infra/db-maintenance/db-maintenance.port.js";

/**
 * 连接级维护语句契约：这些语句不属于任何业务表（三条 PRAGMA 读统计、防御性
 * WAL checkpoint、VACUUM），单设一个仓储收口——管理器不碰连接（事务入口红线），
 * 全部经内部行 repos 取本仓储调用；三条语句均不得包事务。
 */
export interface DbMaintenanceRepository {
    /** 采样当前存储统计（三条无参 PRAGMA 直读）。 */
    readStorageStats(): Promise<StorageStats>;

    /** 防御性 WAL checkpoint：WAL 模式把 -wal 并回主文件，DELETE journal 下 no-op。 */
    walCheckpointFull(): Promise<void>;

    /** VACUUM：重建库文件，把 freelist 页归还文件系统（SQLite 原生拒绝事务内 VACUUM）。 */
    vacuum(): Promise<void>;
}
