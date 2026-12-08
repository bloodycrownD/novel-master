/**
 * VFS 字节导入导出与规则快照的服务口（仓储盲口）：hooks 层不许引 lib/repository，
 * 四个委托口在这里经 RuntimeHolder 拼 core 依赖（io / sessionKkv / workplace）后
 * 转调仓储。入参拼装与改道前 hook 内联版本逐字同参；返回值与 `Result` 错误通道
 * 原样接力，toast 时机仍归 hook。ExportBytesParams 类型走 port（类型口径）。
 *
 * @module lib/service/vfs/vfs-repository.service
 */
import type {AppError, Result} from '@novel-master/core/common';
import type {VfsImportFormat, VfsImportOutcome} from '@novel-master/core/service/vfs';
import type {ExportBytesParams, PickedImportBytes} from '@/lib/repository/port/vfs-io.port';
import {Repositories} from '@/lib/repository/repositories';
import {RuntimeHolder} from '@/lib/service/runtime-holder';

export type {ExportBytesParams} from '@/lib/repository/port/vfs-io.port';

export namespace VfsRepositoryApi {
    /** 刷新会话规则快照（session 域才有；失败静默由调用方决定）：sessionKkv 与 workplace(rootPath) 经 holder 现取。 */
    export function refreshRuleSnapshot(p: {readonly sessionId: string; readonly rootPath: string}): Promise<Result<void, AppError>> {
        const runtime = RuntimeHolder.get();
        return Repositories.get().vfs.refreshRuleSnapshot({sessionId: p.sessionId, sessionKkv: runtime.sessionKkv, workplace: runtime.workplace(p.rootPath)});
    }

    /** 按格式弹系统选择器读入字节；用户取消返回 `Result.ok(null)`。 */
    export function pickImportBytes(format: VfsImportFormat): Promise<Result<PickedImportBytes | null, AppError>> {
        return Repositories.get().vfsIo.pickImportBytes(format);
    }

    /** 两段式导入（`confirmed:false` 首调探测冲突 / `true` 用户确认写入）；io 经 holder 取 runtime.vfsIo()。 */
    export function importBytes(p: {readonly format: VfsImportFormat; readonly targetDir: string; readonly bytes: Uint8Array; readonly fileName: string; readonly confirmed: boolean}): Promise<Result<VfsImportOutcome, AppError>> {
        return Repositories.get().vfsIo.importBytes({io: RuntimeHolder.get().vfsIo(), format: p.format, targetDir: p.targetDir, bytes: p.bytes, fileName: p.fileName, confirmed: p.confirmed});
    }

    /** 统一导出（zip：paths 非空按选中项集合；单文件另存）；io 经 holder 取 runtime.vfsIo()。 */
    export function exportBytes(p: Omit<ExportBytesParams, 'io'>): Promise<Result<'saved' | 'cancelled', AppError>> {
        return Repositories.get().vfsIo.exportBytes({io: RuntimeHolder.get().vfsIo(), ...p});
    }
}
