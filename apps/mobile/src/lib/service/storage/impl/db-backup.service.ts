/**
 * 数据库备份服务薄壳（dbBackup 登记行）：逐方法转调管理器
 * {@link DbBackupManager}（同层依赖整改②：busy 计数、分块落盘与选择器编排等
 * 逻辑本体已搬进 lib/manager/db-backup.manager.ts；BACKUP_RUN_ID 常量随迁，
 * storage.service 与测试的取用通道同步改到 manager）。方法面见
 * `../port/db-backup.port.ts`（DbBackupService）。
 *
 * @module lib/service/storage/impl/db-backup.service
 */
import type {LongTaskRunParams} from '@novel-master/core/service/maintenance';
import type {AppError, Outcome, Result} from '@novel-master/core/common';
import {Services} from '@/lib/service/registry';
import {DbBackupManager} from '@/lib/manager/db-backup.manager';
import type {DbBackupService, DbImportOutcome} from '../port/db-backup.port';

// nm-style: keep-public — 域服务是页面的唯一出口，registry 是唯一调用方，内联会把仓储装配搬进工厂
/** 数据库备份服务：dbBackup 登记行的薄门面，方法面与 DbBackupManager 一致。 */
export class DefaultDbBackupService implements DbBackupService {
    /** 备份管理器（登记行 dbBackupManager）：逻辑本体，每代经登记表现取。 */
    private get manager() { return Services.get('dbBackupManager'); }

    exportToPath(destPath: string): Promise<Outcome<void>> {
        return this.manager.exportToPath(destPath);
    }

    importFromPath(srcPath: string, runParams?: LongTaskRunParams): Promise<Result<DbImportOutcome, AppError>> {
        return this.manager.importFromPath(srcPath, runParams);
    }

    importInvalidatedRuntime(error: unknown): boolean {
        return this.manager.importInvalidatedRuntime(error);
    }

    importFromBytes(bytes: Uint8Array): Promise<Result<DbImportOutcome, AppError>> {
        return this.manager.importFromBytes(bytes);
    }

    exportViaPicker(): Promise<Result<'saved' | 'cancelled', AppError>> {
        return this.manager.exportViaPicker();
    }

    importViaPicker(onRebootstrap: () => void): Promise<Result<'reloaded' | 'cancelled', AppError>> {
        return this.manager.importViaPicker(onRebootstrap);
    }
}
