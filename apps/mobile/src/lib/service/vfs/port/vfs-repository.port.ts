/**
 * VFS 字节导入导出的服务端口（仓储盲口）：hooks 层不许引 lib/repository，
 * 委托口经取值属性（vfsIoRepository 行）转调仓储。实现住 `impl/vfs-repository.service.ts`。
 */
import type {AppError, Result} from '@novel-master/core/common';
import type {VfsImportFormat, VfsImportOutcome} from '@novel-master/core/service/vfs';
import type {ExportBytesParams, PickedImportBytes} from '@/lib/repository/vfs-io/port/vfs-io.port';

export type {ExportBytesParams};

export interface VfsRepositoryService {
    /** 按格式弹系统选择器读入字节；用户取消返回 `Result.ok(null)`。 */
    pickImportBytes(format: VfsImportFormat): Promise<Result<PickedImportBytes | null, AppError>>;
    /** 两段式导入（`confirmed:false` 首调探测冲突 / `true` 用户确认写入）；io 由 vfsIoRepository 行现取。 */
    importBytes(p: {readonly format: VfsImportFormat; readonly targetDir: string; readonly bytes: Uint8Array; readonly fileName: string; readonly confirmed: boolean}): Promise<Result<VfsImportOutcome, AppError>>;
    /** 统一导出（zip：paths 非空按选中项集合；单文件另存）；io 由 vfsIoRepository 行现取。 */
    exportBytes(p: ExportBytesParams): Promise<Result<'saved' | 'cancelled', AppError>>;
}
