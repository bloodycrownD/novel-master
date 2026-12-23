/**
 * 数据库维护仓储 port（连接级管理语句：PRAGMA 统计 / WAL checkpoint / VACUUM）。
 *
 * @module domain/repo/db-maintenance/db-maintenance.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { StorageStats } from "@/internal/infra/db-maintenance/db-maintenance.port.js";

/**
 * 连接级维护语句契约：这些语句不属于任何业务表（三条 PRAGMA 读统计、防御性
 * WAL checkpoint、VACUUM），单设一个仓储收口——管理器不碰连接（事务入口红线），
 * 经仓储行 `dbMaintenanceRepository` 取本仓储调用；三条语句均不得包事务。
 */
export interface DbMaintenancePort {
    /** 采样当前存储统计（三条无参 PRAGMA 直读 + readSoftDeletedBytes 聚合）。 */
    readStorageStats(): Promise<Result<StorageStats, AppError>>;

    /**
   * 已软删数据的估算字节（SQL 聚合，无写入副作用）。
   *
   * 范围 = 已软删项目（`chat_project.deleted_at_ms IS NOT NULL`）下的全部
   * 会话：消息正文与内容、软删范围独占的 `vfs_content_blob.byte_len`、
   * 文件缓存、会话键值。各项均为**不含页与索引开销的下界估算**——行内容
   * 按 SQL `LENGTH` 直加（TEXT 列得字符数），blob 按压缩侧 `byte_len` 计。
   */
    readSoftDeletedBytes(): Promise<Result<number, AppError>>;

    /** 防御性 WAL checkpoint：WAL 模式把 -wal 并回主文件，DELETE journal 下 no-op。 */
    walCheckpointFull(): Promise<Result<void, AppError>>;

    /** VACUUM：重建库文件，把 freelist 页归还文件系统（SQLite 原生拒绝事务内 VACUUM）。 */
    vacuum(): Promise<Result<void, AppError>>;
}
