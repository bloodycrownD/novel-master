/**
 * 存储维护服务：数据库备份导出 / 导入、数据清理统计与执行、诊断日志导出、
 * 云同步「是否已配置」的本地读取、备份任务取消。页面只经 `Services.get().storage` 调用。
 */
import {ABORT_KEY} from '@novel-master/core/abort';
import type {KkvService} from '@novel-master/core/kkv';
import type {SecretStore} from '@novel-master/core/sksp';
import {CloudSyncConfigStore} from '@/lib/service/cloud-sync/cloud-sync-config.store';
import {type DbBackupDeps, DbBackupService} from './db-backup.service';
import {DbMaintenanceService} from './db-maintenance.service';
import {LogExport} from './log-export';

export type StorageService = ReturnType<typeof createStorageService>;

export interface StorageServiceDeps extends DbBackupDeps {
    readonly kkv: KkvService;
    readonly secretStore: SecretStore;
}

// nm-style: keep-public — spec：service 是页面的唯一出口（接口+工厂形态）；ServiceFactory 是唯一调用方，内联会把域装配搬进工厂
// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
export function createStorageService(deps: StorageServiceDeps) {
    return {
        backup: {
            /** 导出全量应用数据库为 `.nmbackup`（副本不含服务商表）；Agent 运行中沿 Result.err 回传。 */
// nm-style: keep-public — 服务契约成员：页面经 Services.get().<域> 调用，键名 / 默认值 / 失败形态住在服务里不进页面，内联即破层
            exportViaPicker: () => DbBackupService.exportViaPicker(deps),

            /** 用所选备份替换应用数据库；库被替换后调用 `onRebootstrap`（页面传 retry）重建 runtime。 */
// nm-style: keep-public — 服务契约成员：页面经 Services.get().<域> 调用，键名 / 默认值 / 失败形态住在服务里不进页面，内联即破层
            importViaPicker: (onRebootstrap: () => void) => DbBackupService.importViaPicker(deps, onRebootstrap),
        },

        maintenance: {
            /** 数据库文件体积 + VACUUM 理论可回收量（只读）；Agent 运行中沿 Result.err 回传。 */
// nm-style: keep-public — 服务契约成员：页面经 Services.get().<域> 调用，键名 / 默认值 / 失败形态住在服务里不进页面，内联即破层
            getStats: () => DbMaintenanceService.getStats(deps),

            /** 执行数据清理（缓存 GC → checkpoint → VACUUM），返回前后文件体积。 */
// nm-style: keep-public — 服务契约成员：页面经 Services.get().<域> 调用，键名 / 默认值 / 失败形态住在服务里不进页面，内联即破层
            run: () => DbMaintenanceService.run(deps),
        },

        /** 合并 logs 目录为单个 .txt 交给系统「另存为」；返回 'saved' / 'cancelled'。 */
// nm-style: keep-public — 服务契约成员：页面经 Services.get().<域> 调用，键名 / 默认值 / 失败形态住在服务里不进页面，内联即破层
        exportLogs: LogExport.export,

        /** 云同步是否已配置：只读本机 KKV / SKSP，不发 S3 请求；读失败沿 Result.err 回传。 */
// nm-style: keep-public — 服务契约成员：页面经 Services.get().<域> 调用，键名 / 默认值 / 失败形态住在服务里不进页面，内联即破层
        cloudSyncLocalStatus: () => CloudSyncConfigStore.getLocalStatus({kkv: deps.kkv, secretStore: deps.secretStore}),

        /** 取消在途的备份导出 / 导入（`backup("local")`）；取消沿返回值或 AbortError 上行。 */
// nm-style: keep-public — 服务契约成员：页面经 Services.get().<域> 调用，键名 / 默认值 / 失败形态住在服务里不进页面，内联即破层
        cancelBackup: () => deps.abortRegistry.abort(ABORT_KEY.backup('local')),
    };
}
