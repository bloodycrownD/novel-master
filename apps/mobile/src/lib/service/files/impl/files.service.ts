/**
 * 文件服务的实现：供其它层做程序化文件操作（文件编辑器的会话保存、技能包导入的
 * 字节拾取）、文件浏览器/编辑器通道的手机端窄接口（VfsServiceHandle /
 * WorkplaceHandle）的装配。包 manager 与 repository，返回 Result；调用方只经
 * 这一个服务互引，不直引仓储实现。端口面见 `../port/files.port.ts`。
 */
import {type AppError, type Result, userVfsUnifiedToolTurnFlag} from '@novel-master/core/common';
import type {PickedImportBytes} from '@/lib/repository/port/vfs-io.port';
import {RuntimeHolder} from '@/lib/service/runtime-holder';
import {UserVfsTurnManager} from '@/lib/service/vfs/impl/user-vfs-turn.service';
import {Repositories} from '@/lib/repository/repositories';
import type {FilesService as FilesPort, VfsServiceHandle, WorkplaceHandle} from '../port/files.port';

export const FilesService: FilesPort = {
    // nm-style: keep-public — 形参收缩后的会话保存出口：runtime/vfs 改经 holder 取（FileEditorScreen 消费，不再传 core 对象）
    /** 会话 scope：保存文件经 userVfsTurn（含锚点 diff 与外部漂移检测）。 */
    async sessionSaveFile(p: {sessionId: string; path: string; content: string; lastKnownContent?: string | null}): Promise<Result<void, unknown>> {
        const runtime = RuntimeHolder.get();
        return UserVfsTurnManager.sessionSaveFile({runtime, sessionId: p.sessionId, vfs: runtime.vfs(), path: p.path, content: p.content, lastKnownContent: p.lastKnownContent});
    },

    /** 选 zip + 拷入缓存 + 读字节 + 归档检查（技能表单页导入预检用）；用户取消返回 null。 */
    // nm-style: keep-public — 文件服务的出口：技能表单页（screens/skills）按依赖方向只经 service 互引，不直引 lib/repository
    async pickBytes(): Promise<Result<PickedImportBytes | null, AppError>> {
        return Repositories.get().vfsIo.pickImportBytes('zip');
    },

    // nm-style: keep-public — 边界薄委托：界面拿不到 runtime，这里是 VFS 通道的唯一手机端出口（FileEditorScreen / GlobalTemplateScreen 消费）
    /** 会话单树 VFS 的手机端句柄：镜像 runtime.vfs()（每次调用返回新实例，调用方自行 memo）。 */
    sessionVfs(): VfsServiceHandle {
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
    },

    // nm-style: keep-public — 边界薄委托：工作区通道的唯一手机端出口（FileReferencePicker 消费）
    /** 绑定工作区根的手机端句柄：镜像 runtime.workplace(rootPath)；根路径仍由调用方按纪律从核心层 VfsRoots 取。 */
    openWorkplace(rootPath: string): WorkplaceHandle {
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
    },

    // nm-style: keep-public — 特性开关的只读薄委托（FileEditorScreen / useVfsFileManager 消费）；开关的 refresh 装配原样留在 bootstrap
    /** 会话写入通道（unified tool turn）是否启用：镜像核心开关 isEnabled()。 */
    unifiedToolTurnEnabled(): boolean {
        return userVfsUnifiedToolTurnFlag.isEnabled();
    },

    // nm-style: keep-public — 模板同步两口的手机端出口（useVfsTemplateSync 消费），同参委托 sessions 服务
    /** 会话工作区拉取项目模板：镜像 runtime.sessions.pullSessionTemplate。 */
    sessionTemplatePull(sessionId: string): Promise<Result<void, AppError>> {
        return RuntimeHolder.get().sessions.pullSessionTemplate(sessionId);
    },

    /** 会话工作区推回项目模板：镜像 runtime.sessions.pushSessionTemplate。 */
    sessionTemplatePush(sessionId: string): Promise<Result<void, AppError>> {
        return RuntimeHolder.get().sessions.pushSessionTemplate(sessionId);
    },
};
