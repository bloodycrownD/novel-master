/**
 * 文件服务端口：供其它层做程序化文件操作（文件编辑器的会话保存、技能包导入的
 * 字节拾取）、文件浏览器/编辑器通道的手机端窄接口（VfsServiceHandle /
 * WorkplaceHandle，props 通道与 skills.vfs() 通道共用同一类型）。包 manager 与
 * repository，返回 Result；调用方只经这一个端口互引，不直引仓储实现。
 * 实现住 `impl/files.service.ts`。
 */
import {type AppError, type Result} from '@novel-master/core/common';
import type {VfsListEntry} from '@novel-master/core/model/vfs';
import type {SessionRuntimeService} from '@novel-master/core/service/chat';
import type {VfsReadResult, VfsService} from '@novel-master/core/service/vfs';
import type {DefaultWorkplaceService} from '@novel-master/core/service/workplace';
import type {SetDirRuleInput, SetFileRuleInput, WorkplaceDirEntry, WorkplaceDirRule, WorkplaceListRow, WorkplaceRuleView} from '@novel-master/core/model/workplace';
import type {PickedImportBytes, VfsIoPort} from '@/lib/repository/vfs-io/port/vfs-io.port';
import type {UserVfsTurnRepo} from '@/lib/repository/vfs/port/user-vfs-turn.port';
import type {ServiceSet} from '@/lib/service/service-set.port';

/** files 行的懒解析依赖（成员名 = 登记表条目名，spec §3.2 files 行）：方法体 deps.X 现取，换代由 install 清行缓存兜底。 */
export interface FilesServiceDeps {
    /** 会话单树 VFS 工厂：sessionVfs 每次调用现建实例（镜像 runtime.vfs()）。 */
    readonly vfs: () => VfsService;
    /** 工作区服务工厂：openWorkplace(rootPath) 现建（镜像 runtime.workplace）。 */
    readonly workplace: (rootPath: string) => DefaultWorkplaceService;
    /** 会话运行时服务：模板同步两口同参委托。 */
    readonly sessions: SessionRuntimeService;
    /** 会话写入通道编排（vfs 域端口，跨域类型经根枢纽取）：sessionSaveFile 同参透传。 */
    readonly userVfsTurnManager: ServiceSet['userVfsTurnManager'];
    /** userVfsTurn 仓储（登记行 userVfsTurnRepo，spec §3.2 #16）：unifiedToolTurnEnabled 经核心开关读口。 */
    readonly userVfsTurnRepo: UserVfsTurnRepo;
    /** VFS IO 仓储：pickImportBytes 走仓储口（不再直引仓储实现）。 */
    readonly vfsIoRepo: VfsIoPort;
}

/**
 * 单树 VFS 的手机端窄接口：文件浏览器/编辑器全链在界面与 hooks 上实际调用过的
 * 核心方法并集（列表 / 读写 / 删除 / 改名 / 相对路径，逐调用点镜像——VfsListManager
 * 的 list、FileEditorScreen 的 read/write、useVfsFileManager 的 relativePath、
 * 删除与移动经 VfsEntryOps / VfsMove 的 mkdir/delete/renamePath/renamePrefix）。
 * 核心包完整服务值结构上可赋给本接口（窄接口是子集），波次过渡期上游可继续传
 * core 值；片5 切上游后 props 链上只流手机端句柄。
 */
export interface VfsServiceHandle {
    /** 列目录。options 是核心包 VfsListServiceOptions 的字段镜像（核心包桶文件未导出该类型，按原字段形状内联）。 */
    list(dir: string, options?: {readonly recursive?: boolean; readonly maxDepth?: number; readonly relativeTo?: string}): Promise<Result<VfsListEntry[], AppError>>;
    /** `path` 相对 `base` 的展示用相对路径（同步纯方法，无 IO）。 */
    relativePath(path: string, base: string): Result<string, AppError>;
    mkdir(path: string): Promise<Result<void, AppError>>;
    read(path: string): Promise<Result<VfsReadResult, AppError>>;
    write(path: string, content: string): Promise<Result<{version: number}, AppError>>;
    /** 删除路径（文件单删，目录按 `recursive` 整树删；`cleanupRules` 时规则清理与删除同事务）。 */
    delete(path: string, options?: {recursive?: boolean; cleanupRules?: boolean}): Promise<Result<void, AppError>>;
    /** 单文件重命名/移动（同目录改名 = rename，跨目录移动 = rename + 前缀变更）。 */
    renamePath(from: string, to: string, options?: {overwrite?: boolean}): Promise<Result<void, AppError>>;
    /** 目录前缀批量重命名（含目录行自身与所有子孙）。 */
    renamePrefix(oldDir: string, newDir: string): Promise<Result<void, AppError>>;
}

/**
 * 工作区服务的手机端窄接口：浏览器栈与 @ 选择器在界面与 hooks 上实际调用过的
 * 核心方法并集（列表 listDir / buildListRows、规则 getDirRule / setDirRule /
 * setFileRule / renameRules、快照 evaluateRuleView（经 RuleSnapshot.refresh 的
 * Pick 依赖面）、展示 relativePath 与根 rootPath），逐调用点镜像。
 */
export interface WorkplaceHandle {
    /** 本服务的工作区根绝对路径（规则读取 / 树评估 / 缓存键的边界）。 */
    readonly rootPath: string;
    /** 某目录的直接子项（纳入状态、展示状态、目录规则、文件数、mtime，顺序即排序结果）。 */
    listDir(dir: string): Promise<Result<WorkplaceDirEntry[], AppError>>;
    /** `path` 相对本服务根的展示用相对路径（同步纯方法，无 IO）。 */
    relativePath(path: string): Result<string, AppError>;
    getDirRule(dirPath: string): Promise<Result<WorkplaceDirRule | undefined, AppError>>;
    setDirRule(input: SetDirRuleInput): Promise<Result<void, AppError>>;
    setFileRule(input: SetFileRuleInput): Promise<Result<void, AppError>>;
    /** 批量重命名绝对路径及其子路径下的规则（rename 目录时用）。 */
    renameRules(oldPrefix: string, newPrefix: string): Promise<Result<void, AppError>>;
    /** 工作区列表行（materializeLiveView 的列表投影）。 */
    buildListRows(): Promise<Result<WorkplaceListRow[], AppError>>;
    /** 评估规则视图（不含文件正文；供规则快照刷新消费）。 */
    evaluateRuleView(): Promise<Result<WorkplaceRuleView, AppError>>;
}

export interface FilesService {
    // nm-style: keep-public — 形参收缩后的会话保存出口：runtime/vfs 改经 holder 取（FileEditorScreen 消费，不再传 core 对象）
    /** 会话 scope：保存文件经 userVfsTurn（含锚点 diff 与外部漂移检测）。 */
    sessionSaveFile(p: {sessionId: string; path: string; content: string; lastKnownContent?: string | null}): Promise<Result<void, unknown>>;
    /** 选 zip + 拷入缓存 + 读字节 + 归档检查（技能表单页导入预检用）；用户取消返回 null。 */
    pickBytes(): Promise<Result<PickedImportBytes | null, AppError>>;
    // nm-style: keep-public — 边界薄委托：界面拿不到 runtime，这里是 VFS 通道的唯一手机端出口（FileEditorScreen / GlobalTemplateScreen 消费）
    /** 会话单树 VFS 的手机端句柄：镜像 runtime.vfs()（每次调用返回新实例，调用方自行 memo）。 */
    sessionVfs(): VfsServiceHandle;
    // nm-style: keep-public — 边界薄委托：工作区通道的唯一手机端出口（FileReferencePicker 消费）
    /** 绑定工作区根的手机端句柄：镜像 runtime.workplace(rootPath)；根路径仍由调用方按纪律从核心层 VfsRoots 取。 */
    openWorkplace(rootPath: string): WorkplaceHandle;
    // nm-style: keep-public — 特性开关的只读薄委托（FileEditorScreen / useVfsFileManager 消费）；开关的 refresh 装配原样留在 bootstrap
    /** 会话写入通道（unified tool turn）是否启用：镜像核心开关 isEnabled()。 */
    unifiedToolTurnEnabled(): boolean;
    // nm-style: keep-public — 模板同步两口的手机端出口（useVfsTemplateSync 消费），同参委托 sessions 服务
    /** 会话工作区拉取项目模板：镜像 runtime.sessions.pullSessionTemplate。 */
    sessionTemplatePull(sessionId: string): Promise<Result<void, AppError>>;
    /** 会话工作区推回项目模板：镜像 runtime.sessions.pushSessionTemplate。 */
    sessionTemplatePush(sessionId: string): Promise<Result<void, AppError>>;
}
