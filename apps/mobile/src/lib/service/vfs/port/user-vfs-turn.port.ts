/**
 * 会话 scope 用户 VFS 操作服务端口：经 userVfsTurn 执行（写盘即时）的会话域
 * 编排面（新建/改名/保存，锚点 diff；失败沿 Result.err 接力）。纯 VFS 部分在
 * vfs.repository。实现住 `impl/user-vfs-turn.service.ts`。
 */
import {type UserVfsTurnExecuteResult} from '@novel-master/core/service/chat';
import {type VfsService} from '@novel-master/core/service/vfs';
import {type Result} from '@novel-master/core/common';
import type {MobileNovelMasterRuntime} from '@/lib/manager/runtime.port';

/** {@link UserVfsTurnManager.executeSessionOp} 选项。 */
export type ExecuteSessionUserVfsOpOptions = {
    /**
   * 批量移动等场景：跳过每次 op 后的状态条刷新，批次末统一
   * {@link UserVfsTurnManager.refreshComposerStatus}。
   * 投影已收窄为仅 annotate；本开关仅合并批次末 notify。
   */
    readonly skipComposerStatusRefresh?: boolean;
};

/** 会话 scope 保存的参数对象（>4 参签名收口）：依赖与语义参数同对象，字段名即文档。 */
export type SessionSaveFileParams = {
    readonly runtime: MobileNovelMasterRuntime;
    readonly vfs: VfsService;
    readonly sessionId: string;
    readonly path: string;
    readonly content: string;
    /** 外部漂移检测基线：与 userVfsTurn 基线不一致时打 external_drift_detected 日志。 */
    readonly lastKnownContent?: string | null;
};

/** 会话 scope 重命名的参数对象。 */
export type SessionRenameFileParams = {
    readonly runtime: MobileNovelMasterRuntime;
    readonly sessionId: string;
    readonly oldPath: string;
    readonly newPath: string;
    readonly options?: ExecuteSessionUserVfsOpOptions;
};

export interface UserVfsTurnService {
    /**
   * 经 userVfsTurn 执行 core 合一操作（build op + executeSessionOp 已在 core 内
   * 合一，`run` 闭包调 `runtime.userVfsTurn` 的会话操作方法）；失败沿 `Result.err`
   * 接力（错误通道迁移四期），调用方 UI 事件收口 formatError → toast。默认成功后
   * 轻量投影状态条。`run` 返回 `null`（save 的 no-op：内容无变化）时与原
   * buildSave 返回 null 的语义一致——直接成功返回，不刷新状态条。
   */
    executeSessionOp(runtime: MobileNovelMasterRuntime, sessionId: string, run: () => Promise<UserVfsTurnExecuteResult | null>, options?: ExecuteSessionUserVfsOpOptions): Promise<Result<void, unknown>>;
    /** 批次结束后补一次状态条投影（仅 annotate，无净 diff）。 */
    refreshComposerStatus(sessionId: string): Promise<void>;
    /** 会话 scope：新建文件经 userVfsTurn（core 合一 createFile）。 */
    sessionCreateFile(runtime: MobileNovelMasterRuntime, sessionId: string, path: string, content?: string): Promise<Result<void, unknown>>;
    /** 会话 scope：新建目录经 userVfsTurn（core 合一 mkdir）。 */
    sessionCreateDirectory(runtime: MobileNovelMasterRuntime, sessionId: string, dirPath: string): Promise<Result<void, unknown>>;
    /** 会话 scope：重命名文件经 userVfsTurn（core 合一 rename）。 */
    sessionRenameFile(p: SessionRenameFileParams): Promise<Result<void, unknown>>;
    /** 会话 scope：保存文件经 userVfsTurn（含锚点 diff；core 合一 save，no-op 返回 null）。 */
    sessionSaveFile(p: SessionSaveFileParams): Promise<Result<void, unknown>>;
}
