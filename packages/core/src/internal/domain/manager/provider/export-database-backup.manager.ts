/**
 * 数据库导出到指定路径（checkpoint → 拷贝 → 清除服务商三表）——双端单源。
 *
 * 平台差异全部经 {@link ExportDatabaseBackupDeps} 注入：WAL checkpoint（两端
 * connection 模块）、库路径解析（desktop 同步 / mobile 异步）、文件拷贝
 * （node copyFile / RN blobFs.cp）。busy 互斥的 acquire/release 配对留在各端壳里，
 * 本对象只覆盖「checkpoint → copy → scrub」这段策略。
 *
 * @module domain/manager/provider/export-database-backup
 */

import {AppError} from "@/internal/errors/app-error.js";
import type {Result} from "@/internal/errors/either.js";
import type {Interrupt, Outcome} from "@/internal/errors/outcome.js";
import type {TdbcConnection} from "@/internal/infra/tdbc/ports/connection.port.js";
import {ProviderTableSnapshotIo} from "@/internal/domain/repo/provider/provider-table-snapshot.js";

/** scrub 导出副本时 ATTACH 的别名（两端逐字一致）。 */
const EXPORT_ATTACH_ALIAS = "export_db";

/** 导出链路的平台注入点。 */
export type ExportDatabaseBackupDeps = {
    /** WAL checkpoint（`busy != 0` 即失败，不进拷贝）：desktop `DesktopDb.checkpoint` / mobile `MobileDb.checkpointMobileDatabase`。 */
    checkpointDatabase: (conn: TdbcConnection) => Promise<Result<void, AppError>>;
    /** 活动库路径解析：desktop `resolveDbPath`（同步）/ mobile `resolveMobileDatabaseFilePath`（异步）。 */
    resolveDbPath: () => string | Promise<string>;
    /** 库文件拷贝：desktop `node:fs/promises.copyFile` / mobile `blobFs().cp`。 */
    copyFile: (srcPath: string, destPath: string) => Promise<void>;
};

/**
 * 数据库导出（checkpoint → 拷贝 → 清除服务商三表）。
 */
export const DatabaseBackupExport = {
    /**
     * 将数据库导出到指定路径（checkpoint → 拷贝 → 清除服务商三表），无文件对话框。
     * 调用方负责 Agent 守卫、目标路径管理与 busy 互斥。
     *
     * 取消策略：copy 前调用 `checkpoint`，命中沿返回值上行（Outcome 通道，
     * Interrupt 是 Outcome 的 cancelled/replaced 分支子集，原样透传），
     * 由各端边界转 IPC_ABORTED。
     */
    async toPath(conn: TdbcConnection, destPath: string, deps: ExportDatabaseBackupDeps, checkpoint?: () => Interrupt | null): Promise<Outcome<void>> {
        const checkpointed = await deps.checkpointDatabase(conn);
        if (!checkpointed.ok) {
            return { kind: "failed", error: checkpointed.error };
        }
        const dbPath = await deps.resolveDbPath();
        const hit = checkpoint?.();
        if (hit != null) {
            return hit;
        }
        await deps.copyFile(dbPath, destPath);
        await ProviderTableSnapshotIo.scrubInDatabase(conn, destPath, EXPORT_ATTACH_ALIAS);
        return { kind: "completed", value: undefined };
    },
} as const;
