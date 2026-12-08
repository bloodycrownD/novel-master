/**
 * VFS 字节导入导出与规则快照的服务端口（仓储盲口）：hooks 层不许引 lib/repository，
 * 四个委托口经 RuntimeHolder 拼 core 依赖（io / sessionKkv / workplace）后转调仓储。
 * 入参拼装与改道前 hook 内联版本逐字同参；返回值与 `Result` 错误通道原样接力，
 * toast 时机仍归 hook。实现住 `impl/vfs-repository.service.ts`。
 */
import type {AppError, Result} from '@novel-master/core/common';
import type {VfsImportFormat, VfsImportOutcome} from '@novel-master/core/service/vfs';
import type {ExportBytesParams, PickedImportBytes} from '@/lib/repository/port/vfs-io.port';

export type {ExportBytesParams};

export interface VfsRepositoryService {
    /** 刷新会话规则快照（session 域才有；失败静默由调用方决定）：sessionKkv 与 workplace(rootPath) 经 holder 现取。 */
    refreshRuleSnapshot(p: {readonly sessionId: string; readonly rootPath: string}): Promise<Result<void, AppError>>;
    /** 按格式弹系统选择器读入字节；用户取消返回 `Result.ok(null)`。 */
    pickImportBytes(format: VfsImportFormat): Promise<Result<PickedImportBytes | null, AppError>>;
    /** 两段式导入（`confirmed:false` 首调探测冲突 / `true` 用户确认写入）；io 经 holder 取 runtime.vfsIo()。 */
    importBytes(p: {readonly format: VfsImportFormat; readonly targetDir: string; readonly bytes: Uint8Array; readonly fileName: string; readonly confirmed: boolean}): Promise<Result<VfsImportOutcome, AppError>>;
    /** 统一导出（zip：paths 非空按选中项集合；单文件另存）；io 经 holder 取 runtime.vfsIo()。 */
    exportBytes(p: Omit<ExportBytesParams, 'io'>): Promise<Result<'saved' | 'cancelled', AppError>>;
}
