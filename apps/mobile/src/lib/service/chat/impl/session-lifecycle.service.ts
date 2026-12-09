/**
 * 会话删除流程（标记 → 清内存 → 后台清理）与异步复制入口（实现）。
 * 端口见 `../port/session-lifecycle.port.ts`。
 */
import {AppError, Result} from '@novel-master/core/common';
import {LogFactory} from '@novel-master/core/common';
import type {ChatSession} from '@novel-master/core/model/chat';
import {SessionViewCache} from '@/lib/logic/chat/chat-session-view-cache';
import {ChatComposerDraft} from '@/lib/logic/chat/composer-draft';
import type {SessionLifecycleManagerDeps, SessionLifecycleManager as SessionLifecycleManagerPort} from '../port/session-lifecycle.port';

const log = LogFactory.create('sessions.lifecycle');

/** 摘除一批会话的内存现场（fire-and-forget 的清内存循环；同步循环包成
 * async 让意外抛错落进 promise 由调用方 catch）。 */
async function evictSessionIds(ids: readonly string[], evictSession: (sessionId: string) => void): Promise<void> {
    for (const sessionId of ids) {
        evictSession(sessionId);
    }
}

// nm-style: keep-public — 登记行 sessionLifecycle 的工厂（registry.ts 唯一消费，spec §3.2）
export function createSessionLifecycle(deps: SessionLifecycleManagerDeps): SessionLifecycleManagerPort {
    return {
        /**
     * 标记成功后立即返回；清内存与后台清理在后台自己跑（purge-deleted 任务由 core
     * 删除事务提交后自行安排，core 调度器同名去重 + 事务提交后执行）。
     * 忙碌（mobile 侧运行态命中或 core delete 守卫拒绝，`SESSION_BUSY`）与失败原样
     * 带回，由调用方决定提示与界面状态。
     */
        // nm-style: keep-public — manager 层对外入口（删除流编排：忙碌守卫 + 标记 + 后台清理），单点是消费 hook 的正常形态
        deleteFlow: async (ids: readonly string[], activeIds: ReadonlySet<string>): Promise<Result<void, AppError>> => {
            const busyId = ids.find(id => activeIds.has(id));
            if (busyId != null) {
                return Result.err(new AppError('SESSION_BUSY', {id: busyId}));
            }
            const marked = await deps.sessionRepo.markDeleted(ids);
            if (!marked.ok) {
                return marked;
            }
            // 标记一提交会话对界面就不存在了：清内存与后台清理都不等，调用方立刻去刷新界面。
            void evictSessionIds(ids, deps.forgetSession).catch(error => {
                log.warn('session evict failed', {error});
            });
            return Result.ok(undefined);
        },

        /** 只落复制占位即返回；搬运由 resumeCopies 后台分批做，失败由占位的 failed 态呈现。 */
        // nm-style: keep-public — manager 层对外入口（复制占位落库），单点是消费 hook 的正常形态
        startCopy: async (id: string): Promise<Result<ChatSession, AppError>> => {
            const copied = await deps.sessionRepo.copy(id);
            if (copied.ok) {
                // 业务失败沿 Result、意外抛错兜成 Result.err，只记录；复制占位流不被后台搬运阻断。
                deps.sessionRepo.resumeCopies()
                    .catch((error: unknown) => Result.err(error))
                    .then(resumed => {
                        if (!resumed.ok) {
                            log.warn('resume copies failed', {error: resumed.error});
                        }
                    });
            }
            return copied;
        },

        /** 删除链的集中清内存：流单元、会话视图缓存、输入草稿（内存 + 持久层）、保活服务（幂等）。 */
        evict: (sessionId: string, projectId: string): void => {
            deps.forgetSession(sessionId);
            SessionViewCache.clear(SessionViewCache.key(projectId, sessionId));
            ChatComposerDraft.clear(sessionId, deps.sessions);
            deps.notifications.stopKeepAliveService(sessionId);
        },
    };
}
