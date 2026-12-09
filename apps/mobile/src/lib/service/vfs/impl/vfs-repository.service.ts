/**
 * VFS 字节导入导出与规则快照的服务实现（仓储盲口）：hooks 层不许引 lib/repository，
 * 四个委托口经登记行 vfsApi 的 deps（vfsRepo / vfsIoRepo）转调仓储。入参拼装与
 * 改道前 hook 内联版本逐字同参；返回值与 `Result` 错误通道原样接力，toast 时机仍
 * 归 hook。端口面见 `../port/vfs-repository.port.ts`。
 *
 * @module lib/service/vfs/impl/vfs-repository.service
 */
import type {AppError, Result} from '@novel-master/core/common';
import type {VfsImportFormat, VfsImportOutcome} from '@novel-master/core/service/vfs';
import type {ExportBytesParams, PickedImportBytes} from '@/lib/repository/vfs-io/port/vfs-io.port';
import type {VfsRepositoryService, VfsRepositoryServiceDeps} from '../port/vfs-repository.port';

// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
/** vfsApi 行的工厂：deps 由登记行注入（懒解析），service 不自己取 runtime。 */
export function createVfsRepositoryApi(deps: VfsRepositoryServiceDeps): VfsRepositoryService {
    return {
    /** 刷新会话规则快照（session 域才有；失败静默由调用方决定）：sessionKkv 与 workplace(rootPath) 由 vfsRepo 行的 deps 现取。 */
    refreshRuleSnapshot(p: {readonly sessionId: string; readonly rootPath: string}): Promise<Result<void, AppError>> {
        return deps.vfsRepo.refreshRuleSnapshot({sessionId: p.sessionId, rootPath: p.rootPath});
    },

    /** 按格式弹系统选择器读入字节；用户取消返回 `Result.ok(null)`。 */
    pickImportBytes(format: VfsImportFormat): Promise<Result<PickedImportBytes | null, AppError>> {
        return deps.vfsIoRepo.pickImportBytes(format);
    },

    /** 两段式导入（`confirmed:false` 首调探测冲突 / `true` 用户确认写入）；io 由 vfsIoRepo 行的 deps 现取。 */
    importBytes(p: {readonly format: VfsImportFormat; readonly targetDir: string; readonly bytes: Uint8Array; readonly fileName: string; readonly confirmed: boolean}): Promise<Result<VfsImportOutcome, AppError>> {
        return deps.vfsIoRepo.importBytes({format: p.format, targetDir: p.targetDir, bytes: p.bytes, fileName: p.fileName, confirmed: p.confirmed});
    },

    /** 统一导出（zip：paths 非空按选中项集合；单文件另存）；io 由 vfsIoRepo 行的 deps 现取。 */
    exportBytes(p: ExportBytesParams): Promise<Result<'saved' | 'cancelled', AppError>> {
        return deps.vfsIoRepo.exportBytes(p);
    },
    };
}
