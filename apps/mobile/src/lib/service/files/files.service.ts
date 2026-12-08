/**
 * 文件服务的出口：供其它层做程序化文件操作（文件编辑器的会话保存、技能包导入的
 * 字节拾取）、文件浏览器/编辑器通道的手机端窄接口（VfsServiceHandle /
 * WorkplaceHandle，props 通道与 skills.vfs() 通道共用同一类型）与装配在
 * RuntimeHolder 上的新工厂成员。包 manager 与 repository，返回 Result；
 * 调用方只经这一个文件互引，不直引仓储实现。
 */
import {type AppError, Result} from '@novel-master/core/common';
import {userVfsUnifiedToolTurnFlag} from '@novel-master/core/common';
import type {VfsListEntry} from '@novel-master/core/model/vfs';
import type {VfsReadResult} from '@novel-master/core/service/vfs';
import type {SetDirRuleInput, SetFileRuleInput, WorkplaceDirEntry, WorkplaceDirRule, WorkplaceListRow, WorkplaceRuleView} from '@novel-master/core/model/workplace';
import {RuntimeHolder} from '@/lib/service/runtime-holder';
import {UserVfsTurnManager} from '@/lib/service/vfs/user-vfs-turn.service';
import type {PickedImportBytes} from '@/lib/repository/port/vfs-io.port';
import {Repositories} from '@/lib/repository/repositories';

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

export namespace FilesService {
    // nm-style: keep-public — 形参收缩后的会话保存出口：runtime/vfs 改经 holder 取（FileEditorScreen 消费，不再传 core 对象）
    /** 会话 scope：保存文件经 userVfsTurn（含锚点 diff 与外部漂移检测）。 */
    export async function sessionSaveFile(p: {sessionId: string; path: string; content: string; lastKnownContent?: string | null}): Promise<Result<void, unknown>> {
        const runtime = RuntimeHolder.get();
        return UserVfsTurnManager.sessionSaveFile({runtime, sessionId: p.sessionId, vfs: runtime.vfs(), path: p.path, content: p.content, lastKnownContent: p.lastKnownContent});
    }

    /** 选 zip + 拷入缓存 + 读字节 + 归档检查（技能表单页导入预检用）；用户取消返回 null。 */
    // nm-style: keep-public — 文件服务的出口：技能表单页（screens/skills）按依赖方向只经 service 互引，不直引 lib/repository
    export async function pickBytes(): Promise<Result<PickedImportBytes | null, AppError>> {
        return Repositories.get().vfsIo.pickImportBytes('zip');
    }

    // nm-style: keep-public — 边界薄委托：界面拿不到 runtime，这里是 VFS 通道的唯一手机端出口（FileEditorScreen / GlobalTemplateScreen 消费）
    /** 会话单树 VFS 的手机端句柄：镜像 runtime.vfs()（每次调用返回新实例，调用方自行 memo）。 */
    export function sessionVfs(): VfsServiceHandle {
        const vfs = RuntimeHolder.get().vfs();
        return {
            list: (dir, options) => vfs.list(dir, options),
            relativePath: (path, base) => vfs.relativePath(path, base),
            mkdir: path => vfs.mkdir(path),
            read: path => vfs.read(path),
            write: (path, content) => vfs.write(path, content),
            delete: (path, options) => vfs.delete(path, options),
            renamePath: (from, to, options) => vfs.renamePath(from, to, options),
            renamePrefix: (oldDir, newDir) => vfs.renamePrefix(oldDir, newDir),
        };
    }

    // nm-style: keep-public — 边界薄委托：工作区通道的唯一手机端出口（FileReferencePicker 消费）
    /** 绑定工作区根的手机端句柄：镜像 runtime.workplace(rootPath)；根路径仍由调用方按纪律从核心层 VfsRoots 取。 */
    export function openWorkplace(rootPath: string): WorkplaceHandle {
        const workplace = RuntimeHolder.get().workplace(rootPath);
        return {
            rootPath: workplace.rootPath,
            listDir: dir => workplace.listDir(dir),
            relativePath: path => workplace.relativePath(path),
            getDirRule: dirPath => workplace.getDirRule(dirPath),
            setDirRule: input => workplace.setDirRule(input),
            setFileRule: input => workplace.setFileRule(input),
            renameRules: (oldPrefix, newPrefix) => workplace.renameRules(oldPrefix, newPrefix),
            buildListRows: () => workplace.buildListRows(),
            evaluateRuleView: () => workplace.evaluateRuleView(),
        };
    }

    // nm-style: keep-public — 特性开关的只读薄委托（FileEditorScreen / useVfsFileManager 消费）；开关的 refresh 装配原样留在 bootstrap
    /** 会话写入通道（unified tool turn）是否启用：镜像核心开关 isEnabled()。 */
    export function unifiedToolTurnEnabled(): boolean {
        return userVfsUnifiedToolTurnFlag.isEnabled();
    }

    // nm-style: keep-public — 模板同步两口的手机端出口（useVfsTemplateSync 消费），同参委托 sessions 服务
    /** 会话工作区拉取项目模板：镜像 runtime.sessions.pullSessionTemplate。 */
    export function sessionTemplatePull(sessionId: string): Promise<Result<void, AppError>> {
        return RuntimeHolder.get().sessions.pullSessionTemplate(sessionId);
    }

    /** 会话工作区推回项目模板：镜像 runtime.sessions.pushSessionTemplate。 */
    export function sessionTemplatePush(sessionId: string): Promise<Result<void, AppError>> {
        return RuntimeHolder.get().sessions.pushSessionTemplate(sessionId);
    }
}
