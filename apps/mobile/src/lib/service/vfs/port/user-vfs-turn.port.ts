/**
 * 会话 scope 用户 VFS 操作服务端口：经 userVfsTurnRepo（core 会话通道）执行（写盘
 * 即时）的会话域编排面（新建/改名/保存，锚点 diff；失败沿 Result.err 接力）。
 * 纯 VFS 部分在 vfs.repository。实现住 `impl/user-vfs-turn.service.ts`。
 */
import {type UserVfsTurnExecuteResult, type AnnotateDraftService as CoreAnnotateDraftService} from '@novel-master/core/service/chat';
import {type Result} from '@novel-master/core/common';
// 跨域依赖类型经根枢纽取（spec §2.1）：域间不许直引别域 port（守卫规则十二①）。
import type {ProjectComposerStatusService} from '../../service-set.port';
import type {UserVfsTurnRepo} from '@/lib/repository/vfs/port/user-vfs-turn.port';

/** userVfsTurnManager 行的懒解析依赖（成员名 = 登记表条目名，spec §3.2 userVfsTurnManager 行）：方法体 deps.X 现取，换代由 install 清行缓存兜底。 */
export interface UserVfsTurnManagerDeps {
    /** userVfsTurn 仓储（登记行 userVfsTurnRepo）：core 会话操作与保存基线读取的收口。 */
    readonly userVfsTurnRepo: UserVfsTurnRepo;
    /** Composer 状态条投影：refreshComposerStatus 经它刷新上条（projects 域端口）。 */
    readonly projectComposerStatus: ProjectComposerStatusService;
    /** annotate 仓储（登记行 annotateDraftRepo）：状态条合并通道的 chip store，同 ProjectComposerStatusService 口径（spec §3.3 参数化）。 */
    readonly annotateDraftRepo: CoreAnnotateDraftService;
}

/** {@link UserVfsTurnService.executeSessionOp} 选项。 */
export type ExecuteSessionUserVfsOpOptions = {
    /**
   * 批量移动等场景：跳过每次 op 后的状态条刷新，批次末统一
   * {@link UserVfsTurnService.refreshComposerStatus}。
   * 投影已收窄为仅 annotate；本开关仅合并批次末 notify。
   */
    readonly skipComposerStatusRefresh?: boolean;
};

/** 会话 scope 保存的参数对象（>4 参签名收口）：语义参数同对象，字段名即文档。 */
export type SessionSaveFileParams = {
    readonly sessionId: string;
    readonly path: string;
    readonly content: string;
    /** 外部漂移检测基线：与 userVfsTurn 基线不一致时打 external_drift_detected 日志。 */
    readonly lastKnownContent?: string | null;
};

/** 会话 scope 重命名的参数对象。 */
export type SessionRenameFileParams = {
    readonly sessionId: string;
    readonly oldPath: string;
    readonly newPath: string;
    readonly options?: ExecuteSessionUserVfsOpOptions;
};

export interface UserVfsTurnService {
    /**
   * 经 userVfsTurnRepo 执行 core 合一操作（build op + executeSessionOp 已在 core 内
   * 合一，`run` 闭包调仓储的会话操作方法）；失败沿 `Result.err`
   * 接力（错误通道迁移四期），调用方 UI 事件收口 formatError → toast。默认成功后
   * 轻量投影状态条。`run` 返回 `null`（save 的 no-op：内容无变化）时与原
   * buildSave 返回 null 的语义一致——直接成功返回，不刷新状态条。
   */
    executeSessionOp(sessionId: string, run: () => Promise<UserVfsTurnExecuteResult | null>, options?: ExecuteSessionUserVfsOpOptions): Promise<Result<void, unknown>>;
    /** 批次结束后补一次状态条投影（仅 annotate，无净 diff）。 */
    refreshComposerStatus(sessionId: string): Promise<void>;
    /** 会话 scope：新建文件经 userVfsTurnRepo（core 合一 createFile）。 */
    sessionCreateFile(sessionId: string, path: string, content?: string): Promise<Result<void, unknown>>;
    /** 会话 scope：新建目录经 userVfsTurnRepo（core 合一 mkdir）。 */
    sessionCreateDirectory(sessionId: string, dirPath: string): Promise<Result<void, unknown>>;
    /** 会话 scope：重命名文件经 userVfsTurnRepo（core 合一 rename）。 */
    sessionRenameFile(p: SessionRenameFileParams): Promise<Result<void, unknown>>;
    /** 会话 scope：保存文件经 userVfsTurnRepo（含锚点 diff；core 合一 save，no-op 返回 null）。 */
    sessionSaveFile(p: SessionSaveFileParams): Promise<Result<void, unknown>>;
}
