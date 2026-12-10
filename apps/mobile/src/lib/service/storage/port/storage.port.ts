/**
 * 存储维护服务端口：数据库备份导出 / 导入、数据清理统计与执行、诊断日志导出、
 * 备份任务取消的方法面。页面只经 `Services.get('storage')` 调用。实现住
 * `impl/storage.service.ts`（DefaultStorageService；数据清理的事务链与 Agent
 * 守卫在核心维护服务入口，本服务只补体积采样与 busy 计数；备份域子件
 * `impl/db-backup.service.ts`，端口见 `db-backup.port.ts`；
 * 日志导出子件 `impl/log-export.ts`）。
 */
import type {AppError, Result} from '@novel-master/core/common';
import type {DocumentIoPort} from '@/lib/repository/document-io/port/document-io.port';
import type {FileIoPort} from '@/lib/repository/file-io/port/file-io.port';
import type {DbBackupService, DbBackupServiceDeps} from './db-backup.port';

export interface StorageServiceDeps extends DbBackupServiceDeps {
    readonly dbBackup: DbBackupService;
}

/** 日志导出域依赖：文件仓储读日志目录，文档仓储走系统「另存为」。 */
export interface LogExportDeps {
    readonly fileIoRepo: FileIoPort;
    readonly documentIoRepo: DocumentIoPort;
}

/** 日志导出域端口：合并 logs 目录为单个 .txt 交给系统「另存为」。 */
export interface LogExport {
    /** 导出全部日志文件；返回 'saved' / 'cancelled'（用户取消保存框）。 */
    export(): Promise<'saved' | 'cancelled'>;
}

export interface StorageService {
    readonly backup: DbBackupService;

    /** 数据清理：`getStats` 采样库体积与可回收量（只读，Agent 运行中不拦）；`run` 执行清理并返回前后体积，Agent 运行中沿 Result.err 回传。 */
    readonly maintenance: {
        getStats(): Promise<Result<{fileBytes: number; reclaimableBytes: number}, AppError>>;
        run(): Promise<Result<{beforeBytes: number; afterBytes: number}, AppError>>;
    };

    /** 日志导出域：合并 logs 目录为单个 .txt 交给系统「另存为」，`export()` 返回 'saved' / 'cancelled'。 */
    readonly logExport: LogExport;

    /** 取消在途的备份导出 / 导入；取消沿返回值或 AbortError 上行。 */
    cancelBackup(): void;
}
