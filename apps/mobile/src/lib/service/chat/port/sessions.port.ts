/**
 * 会话域服务的端口：会话管理唯一出口的方法面与随迁类型。页面与 hooks 只经
 * 这里取形状，实现住 `../impl/sessions.service.ts`（SessionsService 类，deps
 * 由装配方注入）。
 */
import type {ChatSession} from '@novel-master/core/model/chat';
import type {SessionService} from '@novel-master/core/service/chat';
import type {AppError, Result} from '@novel-master/core/common';
import type {AgentFinishedNotification} from '@/lib/manager/agent-finished-notification.manager';
import type {SessionPort} from '@/lib/repository/session/port/session.port';

/** activity() 的一次快照：活跃（生成中）与中断集合，外加变更订阅口。 */
export type SessionsActivity = {
    activeIds: ReadonlySet<string>;
    interruptedIds: ReadonlySet<string>;
    subscribe: (listener: () => void) => () => void;
};

export type SessionsServiceDeps = {
    /** 会话仓储（登记行 sessionRepo）；服务直用，不再经 RepositoryFactory 私有装配。 */
    sessionRepo: SessionPort;
    /** 活跃 run 会话 id（manager.activeSessionIds）；「生成中」徽标的判活源。 */
    activeSessionIds: () => readonly string[];
    /** 中断态会话 id（manager.interruptedSessionIds）；「已中断」徽标的唯一判据。 */
    interruptedSessionIds: () => ReadonlySet<string>;
    /** 某会话是否有进行中的 run（manager.hasActiveRun）；详情页压缩前的本会话判活。 */
    hasActiveRun: (sessionId: string) => boolean;
    /** manager 变更订阅：受理 / 收尾 / 替换均触发。 */
    subscribe: (listener: () => void) => () => void;
    /** 停止生成（manager.stop，R14 中止收口核心：直收 sessionId）。 */
    stop: (sessionId: string) => boolean;
    /** 草稿持久层读写的 core 会话口（ChatComposerDraft.clear 的注入缝）。 */
    sessions: Pick<SessionService, 'getComposerDraftJson' | 'setComposerDraftJson'>;
    /** 完成通知模块单例（stopKeepAliveService 供删除后的保活清场）。 */
    notifications: typeof AgentFinishedNotification;
    /** 会话流遗忘口（sessionStreamUnitManager.forgetSession 的行体转接）。 */
    forgetSession: (sessionId: string) => void;
};

export interface SessionsService {
    list(projectId: string): Promise<Result<ChatSession[], AppError>>;
    /** 新建会话：转发 `autoTitle`，默认名起名去重编号收进核心（spec §二 R17）。 */
    create(projectId: string): Promise<Result<ChatSession, AppError>>;
    rename(id: string, title: string): Promise<Result<ChatSession, AppError>>;
    /** 批量软删除：会话生成中由 core 删除守卫拒绝，`SESSION_BUSY` 原样透传（带会话 id）。 */
    remove(ids: readonly string[], projectId: string): Promise<Result<void, AppError>>;
    /** 异步复制：只落占位；来源忙 / 复制中 / 本地重复点击 → `SESSION_COPYING`。 */
    copy(id: string): Promise<Result<ChatSession, AppError>>;
    /** 停止生成：走单元的 abort 语义；run 已收尾时 abort 不中，不算失败。 */
    stop(sessionId: string): Result<void, AppError>;
    /** 运行态快照：列表徽标与禁用态的判活源，变更经 subscribe 通知。 */
    activity(): SessionsActivity;
    /** 某会话是否有进行中的 run（压缩入口只拦本会话，与聊天页同一口径）。 */
    hasActiveRun(sessionId: string): boolean;
}
