/**
 * VFS 字节导入导出的服务实现（仓储盲口）：hooks 层不许引 lib/repository，
 * 委托口经取值属性（vfsIoRepository 行）转调仓储；返回值与 `Result` 错误通道
 * 原样接力，toast 时机仍归 hook。端口面见 `../port/vfs-repository.port.ts`。
 *
 * @module lib/service/vfs/impl/vfs-repository.service
 */
import type {AppError, Result} from '@novel-master/core/common';
import type {VfsImportFormat, VfsImportOutcome} from '@novel-master/core/service/vfs';
import {Container} from '@/lib/container';
import type {ExportBytesParams, PickedImportBytes} from '@/lib/repository/vfs-io/port/vfs-io.port';
import type {VfsRepositoryService} from '../port/vfs-repository.port';

export class VfsRepositoryApi implements VfsRepositoryService {
    private get vfsIoRepository() { return Container.get('vfsIoRepository'); }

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
}
