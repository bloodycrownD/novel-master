/**
 * 存储维护服务：数据库备份导出 / 导入、数据清理统计与执行、诊断日志导出、
 * 备份任务取消。页面只经 `Services.get().storage` 调用。
 *
 * 数据清理（maintenance）的 mobile 侧实现住在本服务：清理执行链在 core
 * `DbMaintenance.create`（缓存 GC → 防御性 checkpoint → VACUUM，事务外、驱动层互斥串行），
 * 本服务只补 Agent 运行守卫与数据库文件体积采样（blob-util stat）。
 * 错误口径：Agent 运行中守卫沿 `Result.err` 上行；其余平台异常（blobFs stat 等）
 * 仍以 reject 上抛（由调用方 catch 收口）。
 */
import {DbMaintenance, type TdbcConnection} from '@novel-master/core';
import {AppError} from '@novel-master/core/errors';
import {ABORT_KEY, AbortScopeFactory, type AbortRegistry} from '@novel-master/core/abort';
import {assert} from '@novel-master/core/common';
import {Result} from '@novel-master/core/errors';
import type {KkvService} from '@novel-master/core/kkv';
import type {SecretStore} from '@novel-master/core/sksp';
import {MobileDatabaseFilePath} from '@/lib/infra/db/db-file-path';
import {agentActivity} from '@/lib/manager/agent-activity';
import {Repositories} from '@/lib/repository/repositories';
import {createDbBackupService, type DbBackupServiceDeps} from './db-backup.service';
import {maintenanceBusy} from './db-maintenance-busy';
import {LogExport} from './log-export';
import {coreT} from '@/i18n/core';

export type StorageService = ReturnType<typeof createStorageService>;

export interface StorageServiceDeps extends DbBackupServiceDeps {
    readonly kkv: KkvService;
    readonly secretStore: SecretStore;
}

// nm-style: keep-public — spec：service 是页面的唯一出口（接口+类型族形态），ServiceFactory 是唯一调用方
// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
export function createStorageService(deps: StorageServiceDeps) {
    /** 数据库文件体积采样（blob-util stat 的 size 为字符串，统一转 number）。 */
    async function statDatabaseFileBytes(): Promise<number> {
        const dbPath = await MobileDatabaseFilePath.resolve();
        const info = await Repositories.get().fileIo.blobFs().stat(dbPath);
        return Number(info.size);
    }

    /**
     * 采样当前存储统计：数据库文件体积 + VACUUM 理论可回收量（只读 PRAGMA）。
     *
     * 仅用于展示，Agent 运行中抛中文 Error，由调用方决定静默或提示。
     */
    async function getStats(): Promise<Result<{fileBytes: number; reclaimableBytes: number}, AppError>> {
        if (agentActivity.isActive()) {
            return Result.err(new AppError('AGENT_BUSY', {descriptor: {key: 'error.db_backup.maintenance_busy'}, detail: coreT({key: 'error.db_backup.maintenance_busy'})}));
        }
        const [fileBytes, stats] = await Promise.all([statDatabaseFileBytes(), DbMaintenance.create(deps.conn).getStorageStats()]);
        return Result.ok({
            fileBytes,
            reclaimableBytes: stats.reclaimableBytes,
        });
    }

    /**
     * 执行数据清理（缓存 GC → checkpoint → VACUUM），返回前后文件体积。
     * VACUUM 耗时随库体积增长（大库数十秒）；期间计数式置 busy——后台搬运
     * 循环据此让路（与数据清理互斥）。
     * 库是 WAL 模式：VACUUM 前的防御性 checkpoint 保留，它先把 -wal 并回主文件再做
     * VACUUM。体积只采样主文件，不含 -wal。
     */
    async function run(): Promise<Result<{beforeBytes: number; afterBytes: number}, AppError>> {
        if (agentActivity.isActive()) {
            return Result.err(new AppError('AGENT_BUSY', {descriptor: {key: 'error.db_backup.maintenance_busy'}, detail: coreT({key: 'error.db_backup.maintenance_busy'})}));
        }
        // 任务级取消 scope（spec §五移动表：dbMaintenance("local")，**仅入口**；
        // VACUUM / checkpoint 同步段不可中断，UI 不提供取消按钮）。
        const abortScope = AbortScopeFactory.buildScope({});
        deps.abortRegistry.register(ABORT_KEY.dbMaintenance('local'), abortScope);
        try {
            // 本入口没有任何取消来源（UI 不提供取消按钮，registry 也没人 abort）；
            // 命中即不变量破坏，断言而非取消语义。
            assert(abortScope.checkpoint() == null, 'run 未接入取消来源，入口检查点不应命中');
            maintenanceBusy.acquire();
            try {
                const beforeBytes = await statDatabaseFileBytes();
                await DbMaintenance.create(deps.conn).runDatabaseMaintenance();
                const afterBytes = await statDatabaseFileBytes();
                return Result.ok({beforeBytes, afterBytes});
            } finally {
                maintenanceBusy.release();
            }
        } finally {
            deps.abortRegistry.unregister(ABORT_KEY.dbMaintenance('local'), abortScope);
            abortScope.dispose();
        }
    }

    return {
        backup: createDbBackupService(deps),

        /** 数据清理：`getStats` 采样库体积与可回收量，`run` 执行清理并返回前后体积；Agent 运行中沿 Result.err 回传。 */
        maintenance: {getStats, run},

        /** 日志导出域：合并 logs 目录为单个 .txt 交给系统「另存为」，`export()` 返回 'saved' / 'cancelled'。 */
        logExport: LogExport,

        /** 取消在途的备份导出 / 导入；取消沿返回值或 AbortError 上行。 */
        // nm-style: keep-public — 不变量：必须命中 backup 服务在导出/导入中登记的同一把键 backup("local")，键名配对关系住在本服务
        cancelBackup: () => deps.abortRegistry.abort(ABORT_KEY.backup('local')),
    };
}
