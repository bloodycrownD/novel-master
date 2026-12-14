/**
 * VFS 字节导入导出与规则快照的服务端口（仓储盲口）：hooks 层不许引 lib/repository，
 * 委托口经取值属性（vfsRepository / vfsIoRepository 行与 workplaceOps / vfsParts 核心行现取）
 * 转调仓储；界面层的规则标签 / 下一纳入态 / 条目名校验查询同行一行转调（spec §3.3，
 * VfsFileManager 消费）。入参拼装与改道前 hook 内联版本逐字同参；返回值与
 * `Result` 错误通道原样接力，toast 时机仍归 hook。实现住 `impl/vfs-repository.service.ts`。
 */
import type {MessageLike, AppError, Result} from '@novel-master/core/common';
import type {VfsImportFormat, VfsImportOutcome, VfsPartsService} from '@novel-master/core/service/vfs';
import type {InclusionMode} from '@novel-master/core/model/workplace';
import type {ExportBytesParams, PickedImportBytes} from '@/lib/repository/vfs-io/port/vfs-io.port';

export type {ExportBytesParams};

/** 条目名校验查询的注入形状（core VfsParts.validateEntryName 的本地结构化镜像）。 */
export type VfsApiEntryNameValidation = {readonly ok: true} | {readonly ok: false; readonly reason: MessageLike};

/** VFS 错误码展示 descriptor（core formatErrorForUser 返回的本地镜像推导；format-error 文案消费）。 */
export type CoreMessageDescriptor = ReturnType<VfsPartsService['formatErrorForUser']>;

export interface VfsRepositoryService {
    /** 刷新会话规则快照（session 域才有；失败静默由调用方决定）：conn 与 workplace(rootPath) 由 vfsRepository 行现取。 */
    refreshRuleSnapshot(p: {readonly sessionId: string; readonly rootPath: string}): Promise<Result<void, AppError>>;
    /** 按格式弹系统选择器读入字节；用户取消返回 `Result.ok(null)`。 */
    pickImportBytes(format: VfsImportFormat): Promise<Result<PickedImportBytes | null, AppError>>;
    /** 两段式导入（`confirmed:false` 首调探测冲突 / `true` 用户确认写入）；io 由 vfsIoRepository 行现取。 */
    importBytes(p: {readonly format: VfsImportFormat; readonly targetDir: string; readonly bytes: Uint8Array; readonly fileName: string; readonly confirmed: boolean}): Promise<Result<VfsImportOutcome, AppError>>;
    /** 统一导出（zip：paths 非空按选中项集合；单文件另存）；io 由 vfsIoRepository 行现取。 */
    exportBytes(p: ExportBytesParams): Promise<Result<'saved' | 'cancelled', AppError>>;
    /** 纳入模式标签 descriptor（一行转调 workplaceOps 核心行；VfsFileManager 菜单文案消费）。 */
    inclusionModeLabel(mode: InclusionMode): MessageLike;
    /** 下一纳入态（auto→show→hide 循环；菜单「点下去会变成什么」文案与写规则同一来源）。 */
    nextInclusionMode(current: InclusionMode): InclusionMode;
    /** 条目名（路径末段）校验（一行转调 vfsParts 核心行；VfsFileManager 新建/改名弹窗校验消费）。 */
    validateEntryName(name: string): VfsApiEntryNameValidation;
    /** VFS 错误码 → 展示 descriptor（一行转调 vfsParts 核心行；format-error 的 VFS 文案消费）。 */
    formatErrorForUser(error: unknown): CoreMessageDescriptor;
}
