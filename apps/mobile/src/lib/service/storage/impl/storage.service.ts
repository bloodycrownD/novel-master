/**
 * 存储维护服务实现：数据库备份导出 / 导入、数据清理统计与执行、诊断日志导出、
 * 备份任务取消。页面只经 `Container.get('storage')` 调用。方法面与随迁类型见
 * `../port/storage.port.ts`。
 *
 * 数据清理（maintenance）的事务链与 Agent 守卫住核心 `MaintenanceService`
 * （runMaintenance 入口内建 AGENT_BUSY 守卫与取消 scope，R11；经 maintenanceRepository
 * 仓储转调），本服务只补数据库文件体积采样（blob-util stat）与端上 busy 计数；
 * 备份任务取消随 R10/R11 改调核心 cancelBackup（核心登记键 backup("local")，
 * runId 配对见 db-backup 壳）。
 * 错误口径：Agent 运行中守卫沿核心入口 Result.err 上行（同键透传）；其余平台异常
 * （blobFs stat 等）仍以 reject 上抛（由调用方 catch 收口）。
 */
import {AppError} from '@novel-master/core/common';
import {assert} from '@novel-master/core/common';
import {Result} from '@novel-master/core/common';
import {MobileDatabaseFilePath} from '@/lib/infra/db/db-file-path';
import {maintenanceBusy} from '@/lib/logic/storage/db-maintenance-busy';
import {Container} from '@/lib/container';
import {BACKUP_RUN_ID} from '@/lib/manager/db-backup.manager';
import type {StorageService, LogExport as LogExportPort} from '../port/storage.port';
import type {DbBackupService} from '../port/db-backup.port';

// nm-style: keep-public — spec：service 是页面的唯一出口（接口+类型族形态），registry 是唯一调用方
/** 存储维护服务：备份域委托管理器行 dbBackupManager，数据清理/采样/取消住本类；依赖全部为取值属性（每代经登记表现取，不存字段）。 */
export class DefaultStorageService implements StorageService {
    private get conn() { return Container.get('conn'); }
    private get maintenanceRepository() { return Container.get('maintenanceRepository'); }
    private get fileIoRepository() { return Container.get('fileIoRepository'); }

    /** 备份域：管理器行 dbBackupManager 现取（备份逻辑本体住 DbBackupManager，服务互调整改②：dbBackup 行改薄壳后服务不再取服务行）。 */
    get backup(): DbBackupService { return Container.get('dbBackupManager'); }
    /** 日志导出域子件（登记行 logExportManager）：LogExportManager 无内存状态，经行现取。 */
    get logExport(): LogExportPort { return Container.get('logExportManager'); }

    /** 数据清理：`getStats` 采样库体积与可回收量（只读，Agent 运行中不拦）；`run` 执行清理并返回前后体积，Agent 运行中沿 Result.err 回传。 */
    // nm-style: keep-public — port 契约成员（storage.port 的 maintenance 对象方法面）：getStats 是页面（StorageConfigScreen）经 Container.get('storage') 的唯一调用通道，内联即破 port 契约
    readonly maintenance = {
        getStats: async (): Promise<Result<{fileBytes: number, reclaimableBytes: number}, AppError>> => {
            const [fileBytes, stats] = await Promise.all([this.statDatabaseFileBytes(), this.maintenanceRepository.storageStats(this.conn)]);
            if (!stats.ok) {
                return Result.err(stats.error);
            }
            return Result.ok({fileBytes, reclaimableBytes: stats.value.reclaimableBytes});
        },
        /**
         * 执行数据清理（缓存 GC → checkpoint → VACUUM），返回前后文件体积。
         * VACUUM 耗时随库体积增长（大库数十秒）；期间计数式置 busy——后台搬运
         * 循环据此让路（与数据清理互斥）。
         * 库是 WAL 模式：VACUUM 前的防御性 checkpoint 保留，它先把 -wal 并回主文件再做
         * VACUUM。体积只采样主文件，不含 -wal。
         */
        run: async (): Promise<Result<{beforeBytes: number; afterBytes: number}, AppError>> => {
            maintenanceBusy.acquire();
            try {
                const beforeBytes = await this.statDatabaseFileBytes();
                const outcome = await this.maintenanceRepository.runMaintenance(this.conn);
                // cancelled/replaced 在 mobile 无可达来源（无 runId 不登记、无 timeout、
                // 入口检查点同步执行）——命中即不变量破坏，断言而非取消语义。
                assert(outcome.kind === 'completed' || outcome.kind === 'failed', 'maintenance run has no cancel source, cancelled/replaced must not happen');
                if (outcome.kind === 'failed') return Result.err(outcome.error);
                const afterBytes = await this.statDatabaseFileBytes();
                return Result.ok({beforeBytes, afterBytes});
            } finally {
                maintenanceBusy.release();
            }
        },
    };

    /** 取消在途的备份导出 / 导入；取消沿返回值或 AbortError 上行。 */
    // nm-style: keep-public — 不变量：必须命中 backup 服务在导出/导入中登记的同一 runId（BACKUP_RUN_ID 常量两壳共享，键配对关系跨文件成立）
    cancelBackup(): void {
        this.maintenanceRepository.cancelBackup(BACKUP_RUN_ID);
    }

    /** 数据库文件体积采样（blob-util stat 的 size 为字符串，统一转 number）。 */
    private async statDatabaseFileBytes(): Promise<number> {
        const dbPath = await MobileDatabaseFilePath.resolve();
        const info = await this.fileIoRepository.blobFs().stat(dbPath);
        return Number(info.size);
    }
}
