/**
 * 存储维护服务端口：数据库备份导出 / 导入、数据清理统计与执行、诊断日志导出、
 * 备份任务取消的方法面。页面只经 `Services.get().storage` 调用。实现住
 * `impl/storage.service.ts`（数据清理的 mobile 侧实现：Agent 运行守卫 + 数据库
 * 文件体积采样；备份域子件 `impl/db-backup.service.ts`，端口见 `db-backup.port.ts`）。
 */
import type {AppError, Result} from '@novel-master/core/common';
import type {KkvService} from '@novel-master/core/service/kkv';
import type {SecretStore} from '@novel-master/core/driver/sksp';
import type {DbBackupService, DbBackupServiceDeps} from './db-backup.port';
import type {LogExport} from '@/lib/service/storage/impl/log-export';

export interface StorageServiceDeps extends DbBackupServiceDeps {
    readonly kkv: KkvService;
    readonly secretStore: SecretStore;
}

export interface StorageService {
    readonly backup: DbBackupService;

    /** 数据清理：`getStats` 采样库体积与可回收量，`run` 执行清理并返回前后体积；Agent 运行中沿 Result.err 回传。 */
    readonly maintenance: {
        getStats(): Promise<Result<{fileBytes: number; reclaimableBytes: number}, AppError>>;
        run(): Promise<Result<{beforeBytes: number; afterBytes: number}, AppError>>;
    };

    /** 日志导出域：合并 logs 目录为单个 .txt 交给系统「另存为」，`export()` 返回 'saved' / 'cancelled'。 */
    readonly logExport: typeof LogExport;

    /** 取消在途的备份导出 / 导入；取消沿返回值或 AbortError 上行。 */
    cancelBackup(): void;
}
