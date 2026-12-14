/**
 * 数据库备份服务端口：全量 SQLite 数据库导出 / 导入（文件级拷贝 + 服务商表隔离）
 * 的方法面。页面经 `Container.get('storage').backup` 取用；云同步经取值属性现取
 * 管理器行 dbBackupManager（`Container.get('dbBackupManager')`，同层依赖整改②：
 * dbBackup 行改薄壳转调管理器，不再跨域引 impl）。薄壳住
 * `impl/db-backup.service.ts`（DefaultDbBackupService），逻辑本体住
 * lib/manager/db-backup.manager.ts（DbBackupManager）。
 */
import type {AppError, Outcome, Result} from '@novel-master/core/common';
import type {LongTaskRunParams} from '@novel-master/core/service/maintenance';

/**
 * 导入结果：如实回报「活动库文件是否已被替换」与「服务商三表是否已在本机恢复」。
 *
 * 成功路径走返回值；「覆盖已成功、收尾失败」沿 `DB_BACKUP_REPLACE_INCOMPLETE` 走 Result 通道
 * （error-matrix-final R2：全链路纯 Result，异常哨兵已退役）。
 */
export type DbImportOutcome = {
    /** 活动库文件是否已被替换（true ⇒ 调用方持有的 runtime/conn 一律作废，必须先重建再用）。 */
    databaseReplaced: boolean;
    /** 服务商三表是否已在本机恢复成功（false ⇒ 数据库已换但三表丢失，需 UI 提示）。 */
    providerTablesRestored: boolean;
};

export interface DbBackupService {
    /** 导出到指定路径（checkpoint → 拷贝 → 清除服务商表），无分享对话框；busy 互斥与 Agent 守卫/取消 scope（核心入口）覆盖。 */
    exportToPath(destPath: string): Promise<Outcome<void>>;
    /** 从本地快照文件导入（校验 → close → cp 替换 → restore）；`databaseReplaced === true` 时调用方须先重建 runtime。`runParams.runId` 只由会展示取消按钮的 importViaPicker 传。 */
    importFromPath(srcPath: string, runParams?: LongTaskRunParams): Promise<Result<DbImportOutcome, AppError>>;
    /** 「关连接」危险期开始后的失败是否作废了传入的 runtime；true 时调用方必须重建 runtime 再继续。 */
    importInvalidatedRuntime(error: unknown): boolean;
    /** 从内存中的备份字节导入：先分块落盘再走路径级 cp（禁止整包 base64 writeFile）。 */
    importFromBytes(bytes: Uint8Array): Promise<Result<DbImportOutcome, AppError>>;
    /** 导出全量应用数据库为可分享的 `.nmbackup` 文件；`'saved'` 用户完成分享，`'cancelled'` 用户取消选择器。 */
    exportViaPicker(): Promise<Result<'saved' | 'cancelled', AppError>>;
    /** 用所选备份文件替换应用数据库；本机服务商三表在替换后写回，成功后调用方须执行 `onRebootstrap`。 */
    importViaPicker(onRebootstrap: () => void): Promise<Result<'reloaded' | 'cancelled', AppError>>;
}
