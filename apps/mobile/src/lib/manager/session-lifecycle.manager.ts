/**
 * 会话删除流程（标记 → 清内存 → 后台清理）与异步复制入口。
 * 数据清理不在这里做：标记之后会话对界面已经不存在，真正的级联删除由后台 purgeDeleted 完成；
 * 复制只落占位，消息与文件的搬运由 resumeCopies 后台分批完成。
 */
import type {ChatSession, SessionService} from '@novel-master/core/chat';
import {AppError, Result} from '@novel-master/core/errors';
import {LogFactory} from '@novel-master/core/log';
import {SessionViewCache} from '@/services/chat-session-view-cache';
import {ChatComposerDraft} from '@/storage/chat-composer-draft';
import {AgentFinishedNotification} from '@/services/agent-finished-notification';
import type {SessionRepository} from '@/lib/repository/impl/session.repository';

const log = LogFactory.create('sessions.lifecycle');

/** evict 的注入缝：会话流遗忘口（runtime 上的管理器实例）与草稿持久层读写的 core 会话口。 */
export type SessionEvictContext = {
    projectId: string;
    forgetSession: (sessionId: string) => void;
    sessions: Pick<SessionService, 'getComposerDraftJson' | 'setComposerDraftJson'>;
};

export namespace SessionLifecycleManager {
    /**
   * 标记成功后立即返回；清内存与后台清理在后台自己跑。忙碌（mobile 侧运行态命中
   * 或 core delete 守卫拒绝，`SESSION_BUSY`）与失败原样带回，由调用方决定提示与界面状态。
   */
    // nm-style: keep-public — manager 层对外入口（删除流编排：忙碌守卫 + 标记 + 后台清理），单点是消费 hook 的正常形态
    export async function deleteFlow(repo: SessionRepository, evictSession: (sessionId: string) => void, ids: readonly string[], activeIds: ReadonlySet<string>): Promise<Result<void, AppError>> {
        const busyId = ids.find(id => activeIds.has(id));
        if (busyId != null) {
            return Result.err(new AppError('SESSION_BUSY', {id: busyId}));
        }
        const marked = await repo.markDeleted(ids);
        if (!marked.ok) {
            return marked;
        }
        // 标记一提交会话对界面就不存在了：清内存与后台清理都不等，调用方立刻去刷新界面。
        (async () => {
            for (const sessionId of ids) {
                evictSession(sessionId);
            }
            const purged = await repo.purgeDeleted();
            if (!purged.ok) {
                log.warn('session purge failed', {error: purged.error});
            }
        })()
            .catch(error => {
                log.warn('session evict failed', {error});
            });
        return Result.ok(undefined);
    }

    /** 只落复制占位即返回；搬运由 resumeCopies 后台分批做，失败由占位的 failed 态呈现。 */
    // nm-style: keep-public — manager 层对外入口（复制占位落库），单点是消费 hook 的正常形态
    export async function startCopy(repo: SessionRepository, id: string): Promise<Result<ChatSession, AppError>> {
        const copied = await repo.copy(id);
        if (copied.ok) {
            // 业务失败沿 Result、意外抛错兜成 Result.err，只记录；复制占位流不被后台搬运阻断。
            repo.resumeCopies()
                .catch((error: unknown) => Result.err(error))
                .then(resumed => {
                    if (!resumed.ok) {
                        log.warn('resume copies failed', {error: resumed.error});
                    }
                });
        }
        return copied;
    }

    /** 删除链的集中清内存：流单元、会话视图缓存、输入草稿（内存 + 持久层）、保活服务（幂等）。 */
    export function evict(sessionId: string, deps: SessionEvictContext): void {
        deps.forgetSession(sessionId);
        SessionViewCache.clear(SessionViewCache.key(deps.projectId, sessionId));
        ChatComposerDraft.clear(sessionId, deps.sessions);
        AgentFinishedNotification.stopKeepAliveService(sessionId);
    }
}
