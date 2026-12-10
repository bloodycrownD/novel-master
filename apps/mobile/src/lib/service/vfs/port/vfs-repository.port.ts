/**
 * VFS 字节导入导出与规则快照的服务端口（仓储盲口）：hooks 层不许引 lib/repository，
 * 委托口经登记行 vfsApi 的 deps（vfsRepo / vfsIoRepo）转调仓储；界面层的规则标签 /
 * 下一纳入态 / 条目名校验查询经 deps（装配注入 core 单例）一行转调（spec §3.3，
 * VfsFileManager 消费）。入参拼装与改道前 hook 内联版本逐字同参；返回值与
 * `Result` 错误通道原样接力，toast 时机仍归 hook。实现住 `impl/vfs-repository.service.ts`。
 */
import type {MessageLike, AppError, Result} from '@novel-master/core/common';
import type {VfsImportFormat, VfsImportOutcome} from '@novel-master/core/service/vfs';
import type {InclusionMode} from '@novel-master/core/model/workplace';
import type {ExportBytesParams, PickedImportBytes} from '@/lib/repository/vfs-io/port/vfs-io.port';
import type {VfsPort} from '@/lib/repository/vfs/port/vfs.port';
import type {VfsIoPort} from '@/lib/repository/vfs-io/port/vfs-io.port';

export type {ExportBytesParams};

/** 界面层规则标签 / 下一态查询的注入形状（core WorkplaceOpsService 成员的本地结构化镜像）。 */
export type VfsApiWorkplaceOps = {
    inclusionModeLabel(mode: InclusionMode): MessageLike;
    nextInclusionMode(current: InclusionMode): InclusionMode;
};

/** 条目名校验查询的注入形状（core VfsParts.validateEntryName 的本地结构化镜像）。 */
export type VfsApiEntryNameValidation = {readonly ok: true} | {readonly ok: false; readonly reason: MessageLike};

/** vfsApi 行的懒解析依赖（成员名 = 登记表条目名，spec §3.2 vfsApi 行）：方法体 deps.X 现取，换代由 install 清行缓存兜底。 */
export interface VfsRepositoryServiceDeps {
    /** VFS 仓储（登记行 vfsRepo）：规则快照刷新的会话域收口。 */
    readonly vfsRepo: VfsPort;
    /** VFS 导入导出仓储（登记行 vfsIoRepo）：字节拾取 / 两段式导入 / 统一导出。 */
    readonly vfsIoRepo: VfsIoPort;
    /** workplace 规则标签 / 下一纳入态查询（装配注入 core WorkplaceOpsService 单例）。 */
    readonly workplaceOps: VfsApiWorkplaceOps;
    /** 条目名校验查询（装配注入 core VfsParts 单例）。 */
    readonly vfsParts: {validateEntryName(name: string): VfsApiEntryNameValidation};
}

export interface VfsRepositoryService {
    /** 刷新会话规则快照（session 域才有；失败静默由调用方决定）：conn 与 workplace(rootPath) 由 vfsRepo 行的 deps 现取。 */
    refreshRuleSnapshot(p: {readonly sessionId: string; readonly rootPath: string}): Promise<Result<void, AppError>>;
    /** 按格式弹系统选择器读入字节；用户取消返回 `Result.ok(null)`。 */
    pickImportBytes(format: VfsImportFormat): Promise<Result<PickedImportBytes | null, AppError>>;
    /** 两段式导入（`confirmed:false` 首调探测冲突 / `true` 用户确认写入）；io 由 vfsIoRepo 行的 deps 现取。 */
    importBytes(p: {readonly format: VfsImportFormat; readonly targetDir: string; readonly bytes: Uint8Array; readonly fileName: string; readonly confirmed: boolean}): Promise<Result<VfsImportOutcome, AppError>>;
    /** 统一导出（zip：paths 非空按选中项集合；单文件另存）；io 由 vfsIoRepo 行的 deps 现取。 */
    exportBytes(p: ExportBytesParams): Promise<Result<'saved' | 'cancelled', AppError>>;
    /** 纳入模式标签 descriptor（一行转调 deps.workplaceOps；VfsFileManager 菜单文案消费）。 */
    inclusionModeLabel(mode: InclusionMode): MessageLike;
    /** 下一纳入态（auto→show→hide 循环；菜单「点下去会变成什么」文案与写规则同一来源）。 */
    nextInclusionMode(current: InclusionMode): InclusionMode;
    /** 条目名（路径末段）校验（一行转调 deps.vfsParts；VfsFileManager 新建/改名弹窗校验消费）。 */
    validateEntryName(name: string): VfsApiEntryNameValidation;
}
