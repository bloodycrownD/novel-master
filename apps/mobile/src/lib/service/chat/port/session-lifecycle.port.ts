/**
 * 会话删除流程与异步复制入口的端口（标记 → 清内存 → 后台清理）。
 * 数据清理不在这里做：标记之后会话对界面已经不存在，真正的级联删除由后台
 * purgeDeleted 完成；复制只落占位，消息与文件的搬运由 resumeCopies 后台分批
 * 完成。实现住 `../impl/session-lifecycle.service.ts`。
 */
import type {ChatSession} from '@novel-master/core/model/chat';
import type {SessionService} from '@novel-master/core/service/chat';
import type {AppError, Result} from '@novel-master/core/common';
import type {SessionPort} from '@/lib/repository/port/session.port';

/** evict 的注入缝：会话流遗忘口（runtime 上的管理器实例）与草稿持久层读写的 core 会话口。 */
export type SessionEvictContext = {
    projectId: string;
    forgetSession: (sessionId: string) => void;
    sessions: Pick<SessionService, 'getComposerDraftJson' | 'setComposerDraftJson'>;
};

export interface SessionLifecycleManager {
    /**
   * 标记成功后立即返回；清内存与后台清理在后台自己跑（purge-deleted 任务由 core
   * 删除事务提交后自行安排，core 调度器同名去重 + 事务提交后执行）。
   * 忙碌（mobile 侧运行态命中或 core delete 守卫拒绝，`SESSION_BUSY`）与失败原样
   * 带回，由调用方决定提示与界面状态。
   */
    // nm-style: keep-public — manager 层对外入口（删除流编排：忙碌守卫 + 标记 + 后台清理），单点是消费 hook 的正常形态
    deleteFlow(repo: SessionPort, evictSession: (sessionId: string) => void, ids: readonly string[], activeIds: ReadonlySet<string>): Promise<Result<void, AppError>>;
    /** 只落复制占位即返回；搬运由 resumeCopies 后台分批做，失败由占位的 failed 态呈现。 */
    // nm-style: keep-public — manager 层对外入口（复制占位落库），单点是消费 hook 的正常形态
    startCopy(repo: SessionPort, id: string): Promise<Result<ChatSession, AppError>>;
    /** 删除链的集中清内存：流单元、会话视图缓存、输入草稿（内存 + 持久层）、保活服务（幂等）。 */
    evict(sessionId: string, deps: SessionEvictContext): void;
}
