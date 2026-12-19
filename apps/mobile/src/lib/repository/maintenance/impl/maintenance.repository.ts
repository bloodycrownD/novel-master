/**
 * 维护仓储实现：core 维护服务的唯一触点（备份导出 / 导入整段事务 / 存储统计 /
 * 数据清理 / 备份取消的逐字转调，spec §3.2 仓储行 maintenanceRepository）。核心服务经
 * 取值属性现取（核心行 maintenance，原出口单例已退役）；平台注入点在本层固定：
 * 文件机制走 blobFs（登记行 fileIoRepository），连接生命周期（暂停重开 / 关闭 / 驱动注册）
 * 走 MobileDb 单点，库路径走 MobileDatabaseFilePath。
 */
import {CoreServices} from '@novel-master/core/registry';
import type {CoreRows} from '@novel-master/core/registry';
import type {DatabaseMaintenanceResult, DbImportOutcome, ImportSourceValidation, LongTaskRunParams, StorageStats} from '@novel-master/core/service/maintenance';
import type {AppError, Outcome, Result} from '@novel-master/core/common';
import {TdbcOpen} from '@novel-master/core/common';
import type {TdbcConnection} from '@novel-master/core/driver/tdbc';
import {MobileDb} from '@/lib/infra/db/connection';
import {MobileDatabaseFilePath} from '@/lib/infra/db/db-file-path';
import {MOBILE_TDBC_URL} from '@/lib/infra/db/constants';
import {Container} from '@/lib/container';
import type {FileIoPort} from '../../file-io/port/file-io.port';
import type {MaintenanceRepositoryPort} from '../port/maintenance.port';

/** header 校验模式读头字节数（SQLite 魔数长度，核心 SqliteBackupHeader 同款）。 */
const READ_HEAD_BYTES = 16;

// nm-style: keep-public — 仓储是服务层调核心的唯一通道，registry 是唯一调用方
/** core 维护服务的手机端端口适配器：依赖经取值属性现取，方法只收业务参数。 */
export class MaintenanceRepository implements MaintenanceRepository {
    /** core 维护服务（核心行 maintenance）：备份导出/导入、存储统计、数据清理、备份取消。 */
    private get maintenanceCoreService(): CoreRows['maintenanceService'] {
        return CoreServices.get('maintenanceService');
    }

    /** 文件机制（登记行 fileIoRepository）：调用时才查登记表，不攥本代实例。 */
    private get fileIoRepository(): FileIoPort {
        return Container.get('fileIoRepository');
    }

    async exportBackup(conn: TdbcConnection, destPath: string, opts?: LongTaskRunParams): Promise<Outcome<void>> {
        const fs = this.fileIoRepository.blobFs();
        // 平台 deps 注入活动连接（调用方持有的当代 conn，与 import 链 getLiveConnection 同口径）：
        // 核心管理器不取 conn 条目（拍板⑨「管理器不碰连接」）。
        return this.maintenanceCoreService.exportBackup(destPath, {getConnection: async () => conn, checkpointDatabase: MobileDb.checkpointMobileDatabase, resolveDbPath: MobileDatabaseFilePath.resolve, copyFile: async (from: string, to: string) => { await fs.cp(from, to); }}, opts);
    }

    async importBackupToPath(params: {srcPath: string; validate?: ImportSourceValidation} & LongTaskRunParams): Promise<Outcome<DbImportOutcome>> {
        const {srcPath, validate, ...runParams} = params;
        const fs = this.fileIoRepository.blobFs();
        return this.maintenanceCoreService.importBackupToPath({srcPath, validate, ...runParams, deps: {
            resolveDbPath: MobileDatabaseFilePath.resolve,
            getLiveConnection: () => MobileDb.getMobileConnection(),
            exists: (path: string) => fs.exists(path),
            copyFile: (srcPath: string, destPath: string) => fs.cp(srcPath, destPath).then(() => undefined),
            readSourceHead: async (srcPath: string) => {
                // blobFs 无定位读（readFile 整读大备份必 OOM、readStream 无提前关闭会把
                // 全文件按 16 字节切块刷事件）：slice 头 16 字节到伴生临时文件再整读。
                // ascii 每字节一字符，charCodeAt 还原（与落盘 writeStream('ascii') 同一编码约定）。
                const headPath = `${srcPath}.head`;
                await fs.slice(srcPath, headPath, 0, READ_HEAD_BYTES);
                try {
                    const head: string = await fs.readFile(headPath, 'ascii');
                    return Uint8Array.from(head.slice(0, READ_HEAD_BYTES), c => c.charCodeAt(0));
                } finally {
                    await fs.unlink(headPath).catch(() => undefined);
                }
            },
            probeSource: async (srcPath: string) => {
                const srcExists = await fs.exists(srcPath);
                if (!srcExists) return {exists: false, size: 0};
                const info = await fs.stat(srcPath);
                return {exists: true, size: Number(info.size)};
            },
            pauseReopen: () => MobileDb.pauseReopen(),
            resumeReopen: () => MobileDb.resumeReopen(),
            closeConnection: () => MobileDb.closeMobileConnection(),
            removeJournalSidecars: async (dbPath: string) => {
                for (const suffix of ['-wal', '-shm']) {
                    if (await fs.exists(`${dbPath}${suffix}`)) await fs.unlink(`${dbPath}${suffix}`);
                }
            },
            openRestoreConnection: async () => {
                // 必须走 db/connection 的单点注册：驱动注册表是 last-wins，直接调
                // 无参的 registerOpSqliteDriver() 会把带后台探测的版本覆盖掉。
                MobileDb.registerMobileOpSqliteDriver();
                return TdbcOpen.open(MOBILE_TDBC_URL, {driver: 'op-sqlite'});
            },
            deleteBakOnSuccess: false,
            removeFile: (path: string) => fs.unlink(path).then(() => undefined),
        }});
    }

    storageStats(conn: TdbcConnection): Promise<Result<StorageStats, AppError>> {
        return this.maintenanceCoreService.storageStats();
    }

    runMaintenance(conn: TdbcConnection, opts?: LongTaskRunParams): Promise<Outcome<DatabaseMaintenanceResult>> {
        return this.maintenanceCoreService.runMaintenance(opts);
    }

    cancelBackup(runId: string): void {
        this.maintenanceCoreService.cancelBackup(runId);
    }
}
