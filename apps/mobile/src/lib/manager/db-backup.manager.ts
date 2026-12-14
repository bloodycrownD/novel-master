/**
 * 全量 SQLite 数据库导出/导入（文件级拷贝 + 服务商表隔离）。
 *
 * 大备份（数十～上百 MB）禁止整包读入 JS / base64 往返，导入统一走路径级 cp。
 *
 * 调用链契约（两端一致）：**换库 → 重建 runtime → 用新 runtime 记账 → 再放互斥令牌**。
 * 导入函数只负责库面动作，并如实回报「库文件是否已被替换」
 * （{@link DbImportOutcome.databaseReplaced}）；调用方据此决定是否重建 runtime，
 * 记账必须排在重建之后，互斥令牌必须排在记账之后。
 *
 * R10/R11 缩壳：校验 → 快照 → 关连接 → 替换 → 恢复 → 失败分流的整段事务、
 * AGENT_BUSY 守卫与取消 scope 登记都住核心 `MaintenanceService`（经
 * maintenanceRepository 仓储转调），平台注入点在仓储构造时固定；本壳只保留 mobile
 * 的 busy 计数、内存字节落盘与选择器编排。
 *
 * @module lib/manager/db-backup.manager
 */
import {Platform} from 'react-native';
import {types} from '@react-native-documents/picker';
import type {LongTaskRunParams} from '@novel-master/core/service/maintenance';
import type {Outcome} from '@novel-master/core/common';
import {AbortError} from '@novel-master/core/common';
import {AppError} from '@novel-master/core/common';
import {Result} from '@novel-master/core/common';
import {maintenanceBusy} from '@/lib/logic/storage/db-maintenance-busy';
import type {ExportViaPickerOptions} from '@/lib/repository/document-io/port/document-io.port';
import {Container} from '@/lib/container';
import type {DbImportOutcome} from '@/lib/service/storage/port/db-backup.port';

const BACKUP_EXT = '.nmbackup';
/** 分块落盘，避免 100MB+ Uint8Array → 单次 base64 撑爆 Hermes 堆。 */
const WRITE_CHUNK_BYTES = 256 * 1024;
/** 备份任务的 runId（spec §五移动表 backup("local")）：export/import 入口登记键与 cancelBackup 取消键的配对约定（storage.service 的 cancelBackup 引同一常量）。 */
export const BACKUP_RUN_ID = 'local';

/** 核心 Outcome → port Result：known 失败沿 err；cancelled/replaced 按「取消不是错误」以 AbortError 上行（与 exportToPath 的 Outcome→AbortError 映射同款）。 */
function outcomeToImportResult(outcome: Outcome<DbImportOutcome>): Result<DbImportOutcome, AppError> {
    if (outcome.kind === 'completed') return Result.ok(outcome.value);
    if (outcome.kind === 'failed') return Result.err(outcome.error);
    // nm-throw: keep — 本项目约定——importFromPath 返回 Result、无取消控制流通道，取消（不是错误）只能以 AbortError 上行；mobile 导入链路无取消检查点，此分支实际不可达（无 timeout、入口检查点同步执行、事务段不设点），与 exportToPath 的 Outcome→AbortError 映射同语义兜底
    throw AbortError.create();
}

// 逻辑逐字来自 lib/service/storage/impl/db-backup.service.ts 的 DefaultDbBackupService（同层依赖整改②：dbBackup 服务行被 storage / cloud-sync 两服务消费，自身有 busy 计数与选择器编排逻辑，降级为管理器；依赖改类内取值属性，登记行 dbBackupManager）。
/** 数据库备份管理器（R10 缩壳）：busy 计数 + 选择器编排，事务/守卫/取消经 maintenanceRepository 仓储走核心。 */
export class DbBackupManager {
    // 依赖构造参数改取值属性：连接与三仓储每代经登记表现取，不存字段。
    private get conn() { return Container.get('conn'); }
    private get maintenanceRepository() { return Container.get('maintenanceRepository'); }
    private get fileIoRepository() { return Container.get('fileIoRepository'); }
    private get documentIoRepository() { return Container.get('documentIoRepository'); }

    /**
     * 将数据库导出到指定路径（checkpoint → 拷贝 → 清除服务商表），无分享对话框。
     * Agent 守卫与任务级取消 scope 在核心 exportBackup 入口（R11）；云同步直调路径
     * 自带 sync_busy 入口守卫，Agent 运行中到不了这里。
     *
     * busy 互斥在此底层置位（计数/令牌配对）：云同步等直调路径不经上层包装
     * 也能被覆盖，期间归一/压缩后台循环让路。
     */
    async exportToPath(destPath: string): Promise<Outcome<void>> {
        maintenanceBusy.acquire();
        try {
            // return await（非裸 return）：async try-finally 里裸 return promise 的 finally 先于 settle 执行，release 会提前放行 busy。
            return await this.maintenanceRepository.exportBackup(this.conn, destPath);
        } finally {
            maintenanceBusy.release();
        }
    }

    /**
     * 从本地快照文件导入数据库（校验 → close → cp 替换 → restore），无选择器与 rebootstrap。
     * 调用方须在 `databaseReplaced === true` 时先重建 runtime，再记账、最后放互斥令牌。
     * `runParams.runId` 只由会展示取消按钮的 importViaPicker 传（云同步直调缺省不登记）。
     *
     * busy 互斥在此底层置位（计数/令牌配对）：「关连接 + 覆盖库文件」的
     * 最危险窗口与恢复三表全程覆盖，云同步直调路径同样被保护。
     */
    async importFromPath(srcPath: string, runParams?: LongTaskRunParams): Promise<Result<DbImportOutcome, AppError>> {
        maintenanceBusy.acquire();
        try {
            return outcomeToImportResult(await this.maintenanceRepository.importBackupToPath({srcPath, validate: 'existence', ...runParams}));
        } finally {
            maintenanceBusy.release();
        }
    }

    /**
     * 「关连接」危险期开始后的失败是否作废了传入的 runtime：连接在导入中段已被关闭，
     * 库文件本身保持旧库（已回滚）或已换代（`DB_BACKUP_REPLACE_INCOMPLETE`），
     * 但传入 runtime 持有的已关闭连接无法自愈（desktop 单例有懒建自愈，mobile 没有），
     * 调用方判定为 true 时必须重建 runtime 再继续。
     */
    importInvalidatedRuntime(error: unknown): boolean {
        return error instanceof AppError && (error.key === 'DB_BACKUP_REPLACE_INCOMPLETE' || error.key === 'DB_BACKUP_IMPORT_FAILED');
    }

    /**
     * 从内存中的备份字节导入：先分块落盘再走路径级 cp（禁止整包 base64 writeFile）。
     * 调用方须在 `databaseReplaced === true` 时先重建 runtime，再记账、最后放互斥令牌。
     *
     * busy 互斥只包核心导入事务（与旧壳同窗口，落盘不占互斥）；魔数校验随 R10
     * 进核心（header 模式读落盘 tmp 的头 16 字节，SqliteBackupHeader 撤桶后端上不再直引）。
     */
    async importFromBytes(bytes: Uint8Array): Promise<Result<DbImportOutcome, AppError>> {
        const fs = this.fileIoRepository.blobFs();
        const tmpPath = `${fs.dirs.CacheDir}/import-bytes-${Date.now()}${BACKUP_EXT}`;
        try {
            // 分块 ascii 写入，避免整包 `String.fromCharCode` / `btoa`。
            const stream = await fs.writeStream(tmpPath, 'ascii', false);
            try {
                for (let offset = 0; offset < bytes.length; offset += WRITE_CHUNK_BYTES) {
                    const end = Math.min(offset + WRITE_CHUNK_BYTES, bytes.length);
                    const slice = bytes.subarray(offset, end);
                    await stream.write(this.fileIoRepository.bytesToAsciiString(slice));
                }
            } finally {
                await stream.close();
            }
            maintenanceBusy.acquire();
            try {
                return outcomeToImportResult(await this.maintenanceRepository.importBackupToPath({srcPath: tmpPath, validate: 'header'}));
            } finally {
                maintenanceBusy.release();
            }
        } finally {
            await fs.unlink(tmpPath).catch(() => undefined);
        }
    }

    /**
     * 导出全量应用数据库为可分享的 `.nmbackup` 文件（副本不含服务商表）。
     * Agent 运行中沿核心守卫在 write 段返回 `AGENT_BUSY`（R11 守卫进核心入口，
     * 选择器窗口先于守卫）；@returns `'saved'` 用户完成分享；`'cancelled'` 用户取消选择器。
     */
    async exportViaPicker(): Promise<Result<'saved' | 'cancelled', AppError>> {
        maintenanceBusy.acquire();
        try {
            const exportOptions: ExportViaPickerOptions = {
                fileName: 'nmbackup.db',
                mimeType: 'application/octet-stream',
                copy: Platform.OS === 'ios',
                write: destPath => this.maintenanceRepository.exportBackup(this.conn, destPath, {runId: BACKUP_RUN_ID}).then(outcome => {
                    // nm-throw: keep — 本项目约定——mobile DocumentIo 契约（@/lib/repository/document-io/port/document-io.port）的 write 回调是 `(tmpPath) => Promise<void>`，无 Result/控制流形参，失败只能以 reject 上报；exportBackup 的已知失败在此转 throw，document-io 实现原样透传给 exportBytes 的调用方 catch
                    if (outcome.kind === 'failed') throw outcome.error;
                    // nm-throw: keep — 本项目约定——同上 DocumentIo.write 无控制流通道，取消（不是错误）只能以 AbortError reject 传递；document-io 实现按 isAbortLikeError 收编为「用户取消」返回 'cancelled'
                    if (outcome.kind !== 'completed') throw AbortError.create();
                }),
            };
            return Result.ok(await this.documentIoRepository.exportBytes(exportOptions));
        } finally {
            maintenanceBusy.release();
        }
    }

    /**
     * 用所选备份文件替换应用数据库；本机服务商三表在替换后写回。
     * 大文件仅 keepLocalCopy + 路径级 cp，不读入 JS 堆。
     * Agent 运行中沿核心守卫在导入段返回 `AGENT_BUSY`（R11 守卫进核心入口，
     * 选择器窗口先于守卫）；取消 scope 由核心按 runId 登记，cancelBackup 配对取消。
     * 调用方须在成功后执行 `onRebootstrap`（例如 NovelMasterProvider.retry）。
     */
    async importViaPicker(onRebootstrap: () => void): Promise<Result<'reloaded' | 'cancelled', AppError>> {
        maintenanceBusy.acquire();
        try {
            const picked = await this.documentIoRepository.pickToLocalPath({mimeTypes: [types.allFiles], localFileName: 'import.nmbackup'});
            if (picked == null) {
                // 用户在选择器里取消：库没换、runtime 没重建，与「确认后取消」同语义。
                return Result.ok('cancelled');
            }

            const imported = await this.importFromPath(picked.fsPath, {runId: BACKUP_RUN_ID});
            if (!imported.ok) {
                // 关连接之后的失败：传入 runtime 的连接已作废，库文件本身已回滚到旧库——
                // 与成功路径一样重建，否则 runtime 会持有一条已关闭的连接直到重启。
                if (this.importInvalidatedRuntime(imported.error)) {
                    onRebootstrap();
                }
                return Result.err(imported.error);
            }
            onRebootstrap();
            return Result.ok('reloaded');
        } finally {
            maintenanceBusy.release();
        }
    }
}
