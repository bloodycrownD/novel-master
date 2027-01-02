/**
 * 数据库导出到指定路径（checkpoint → 拷贝 → 清除服务商三表）——双端单源。
 *
 * 平台差异全部经 {@link ExportDatabaseBackupDeps} 注入：WAL checkpoint（两端
 * connection 模块）、库路径解析（desktop 同步 / mobile 异步）、文件拷贝
 * （node copyFile / RN blobFs.cp）。busy 互斥的 acquire/release 配对留在各端壳里，
 * 本对象只覆盖「checkpoint → copy → scrub」这段策略。三表清空走内部行
 * backupTableRepository（repository/backup，deps 注入的连接作方法首参上传）。
 *
 * @module domain/manager/maintenance/export-database-backup
 */

import {AppError} from "@/api/common/errors/app-error.js";
import {CoreContainer} from "@/api/registry/core-container.js";
import type {Result} from "@/api/common/errors/result.js";
import {Interrupt, Completed, Failed, Outcome} from "@/api/common/errors/outcome.js";
import type {TdbcConnection} from "@/api/driver/tdbc.js";

/** scrub 导出副本时 ATTACH 的别名（两端逐字一致）。 */
const EXPORT_ATTACH_ALIAS = "export_db";

/** 导出链路的平台注入点（两端平台能力，不在登记表——保留方法参数注入）。 */
export type ExportDatabaseBackupDeps = {
    /** 活动连接（checkpoint 与 scrub 的目标库）：desktop `DesktopDb.get` / mobile 调用方持有的当代连接（与 import 链 getLiveConnection 同口径注入，管理器不取 conn 条目）。 */
    getConnection: () => Promise<TdbcConnection>;
    /** WAL checkpoint（`busy != 0` 即失败，不进拷贝）：desktop `DesktopDb.checkpoint` / mobile `MobileDb.checkpointMobileDatabase`。 */
    checkpointDatabase: (conn: TdbcConnection) => Promise<Result<void, AppError>>;
    /** 活动库路径解析：desktop `resolveDbPath`（同步）/ mobile `resolveMobileDatabaseFilePath`（异步）。 */
    resolveDbPath: () => string | Promise<string>;
    /** 库文件拷贝：desktop `node:fs/promises.copyFile` / mobile `blobFs().cp`。 */
    copyFile: (srcPath: string, destPath: string) => Promise<void>;
};

/**
 * 数据库导出（checkpoint → 拷贝 → 清除服务商三表；原 DatabaseBackupExport
 * 对象字面量补成类，登记内部行 databaseBackupExport）：依赖构造参数改取值属性
 * （对象装配拍板②）——conn 改当代条目取值；平台注入 deps 与 checkpoint 是
 * 每次调用的数据参数，保留。无内存状态，与原单例语义一致。
 */
export class DatabaseBackupExport {
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get backupTableRepository() { return CoreContainer.get("backupTableRepository"); }
    /**
     * 将数据库导出到指定路径（checkpoint → 拷贝 → 清除服务商三表），无文件对话框。
     * 调用方负责 Agent 守卫、目标路径管理与 busy 互斥。
     *
     * 取消策略：copy 前调用 `checkpoint`，命中沿返回值上行（Outcome 通道，
     * Interrupt 是 Outcome 的 cancelled/replaced 分支子集，原样透传），
     * 由各端边界转 IPC_ABORTED。
     *
     * nm-style: keep-public — 唯一生产调用点是 api/service/maintenance 的薄门面转调
     * （跨层唯一入口，§4.1 允许保留）；内联落点在 service 层文件（不在 manager 侧），
     * 且本方法承载「checkpoint → copy → scrub」顺序不变量与平台注入协议
     * {@link ExportDatabaseBackupDeps}（WAL checkpoint / 库路径解析 / 文件拷贝三个
     * 独立 IO 注入点），测试以注入 deps 走整链。
     */
    async toPath(destPath: string, deps: ExportDatabaseBackupDeps, checkpoint?: () => Interrupt | null): Promise<Outcome<void>> {
        // 活动连接由平台 deps 注入（拍板⑨「管理器不碰连接」：this.conn
        // 不许出现在管理器里；import 链 getLiveConnection 同款注入口径）。
        const conn = await deps.getConnection();
        const checkpointed = await deps.checkpointDatabase(conn);
        // nm-style: keep-branch — 纯传错判断（上一步错误原样交还），按 3.6 例外保留提前返回。
        if (!checkpointed.ok) {
            return new Failed(checkpointed.error);
        }
        const dbPath = await deps.resolveDbPath();
        const hit = checkpoint?.();
        if (hit != null) {
            return hit;
        }
        await deps.copyFile(dbPath, destPath);
        const scrubbed = await this.backupTableRepository.scrubAttached(conn, destPath, EXPORT_ATTACH_ALIAS);
        if (!scrubbed.ok) {
            return new Failed(scrubbed.error);
        }
        return new Completed(undefined);
    }
}
