/**
 * VFS 字节导入导出与规则快照的服务实现（仓储盲口）：hooks 层不许引 lib/repository，
 * 委托口经取值属性（vfsRepository / vfsIoRepository 行与 workplaceOps / vfsParts 核心行现取）转调
 * 仓储；界面层的规则标签 / 下一纳入态 / 条目名校验查询同行一行转调。入参拼装与
 * 改道前 hook 内联版本逐字同参；返回值与 `Result` 错误通道原样接力，toast 时机仍
 * 归 hook。端口面见 `../port/vfs-repository.port.ts`。
 *
 * @module lib/service/vfs/impl/vfs-repository.service
 */
import type {MessageLike, AppError, Result} from '@novel-master/core/common';
import type {InclusionMode} from '@novel-master/core/model/workplace';
import type {VfsImportFormat, VfsImportOutcome} from '@novel-master/core/service/vfs';
import {CoreServices} from '@novel-master/core/registry';
import {Container} from '@/lib/container';
import type {ExportBytesParams, PickedImportBytes} from '@/lib/repository/vfs-io/port/vfs-io.port';
import type {CoreMessageDescriptor, VfsApiEntryNameValidation, VfsRepositoryService} from '../port/vfs-repository.port';

export class VfsRepositoryApi implements VfsRepositoryService {
    private get vfsRepository() { return Container.get('vfsRepository'); }
    private get vfsIoRepository() { return Container.get('vfsIoRepository'); }
    private get WorkplaceOpsCoreService() { return CoreServices.get('workplaceOpsService'); }
    private get VfsPartsCoreService() { return CoreServices.get('vfsService'); }

    /** 刷新会话规则快照（session 域才有；失败静默由调用方决定）：conn 与 workplace(rootPath) 由 vfsRepository 行现取。 */
    refreshRuleSnapshot(p: {readonly sessionId: string; readonly rootPath: string}): Promise<Result<void, AppError>> {
        return this.vfsRepository.refreshRuleSnapshot({sessionId: p.sessionId, rootPath: p.rootPath});
    }

    /** 按格式弹系统选择器读入字节；用户取消返回 `Result.ok(null)`。 */
    pickImportBytes(format: VfsImportFormat): Promise<Result<PickedImportBytes | null, AppError>> {
        return this.vfsIoRepository.pickImportBytes(format);
    }

    /** 两段式导入（`confirmed:false` 首调探测冲突 / `true` 用户确认写入）；io 由 vfsIoRepository 行现取。 */
    importBytes(p: {readonly format: VfsImportFormat; readonly targetDir: string; readonly bytes: Uint8Array; readonly fileName: string; readonly confirmed: boolean}): Promise<Result<VfsImportOutcome, AppError>> {
        return this.vfsIoRepository.importBytes({format: p.format, targetDir: p.targetDir, bytes: p.bytes, fileName: p.fileName, confirmed: p.confirmed});
    }

    /** 统一导出（zip：paths 非空按选中项集合；单文件另存）；io 由 vfsIoRepository 行现取。 */
    exportBytes(p: ExportBytesParams): Promise<Result<'saved' | 'cancelled', AppError>> {
        return this.vfsIoRepository.exportBytes(p);
    }

    /** 纳入模式标签 descriptor（一行转调 workplaceOps 核心行）。 */
    inclusionModeLabel(mode: InclusionMode): MessageLike {
        return this.WorkplaceOpsCoreService.inclusionModeLabel(mode);
    }

    /** 下一纳入态（auto→show→hide 循环）。 */
    nextInclusionMode(current: InclusionMode): InclusionMode {
        return this.WorkplaceOpsCoreService.nextInclusionMode(current);
    }

    /** 条目名（路径末段）校验（一行转调 vfsParts 核心行）。 */
    validateEntryName(name: string): VfsApiEntryNameValidation {
        return this.VfsPartsCoreService.validateEntryName(name);
    }

    /** VFS 错误码 → 展示 descriptor（一行转调 vfsParts 核心行）。 */
    formatErrorForUser(error: unknown): CoreMessageDescriptor {
        return this.VfsPartsCoreService.formatErrorForUser(error);
    }
}
