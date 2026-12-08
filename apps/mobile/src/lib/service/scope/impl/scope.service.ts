/**
 * 手机端 scope 服务实现：Sync {@link PersistentState} project/session pointers with
 * in-memory scope。快照类型住 `@/lib/model/scope/mobile-scope-snapshot`，方法面见
 * `../port/scope.port.ts`。
 *
 * @module lib/service/scope/impl/scope.service
 */

import {Result, AppError} from '@novel-master/core/common';
import type {ChatSession} from '@novel-master/core/model/chat';
import type {MobileNovelMasterRuntime} from '../../../manager/runtime.port';
import type {MobileScopeSnapshot} from '@/lib/model/scope/mobile-scope-snapshot';
import type {ScopeService} from '../port/scope.port';

/** 回退落点：`updatedAtMs` 最大的在用会话；复制占位（`copyStatus` 非空）不作候选。 */
function pickLatestSession(sessions: readonly ChatSession[]): ChatSession | undefined {
    let latest: ChatSession | undefined;
    for (const session of sessions) {
        if (session.copyStatus != null) {
            continue;
        }
        if (latest == null || session.updatedAtMs > latest.updatedAtMs) {
            latest = session;
        }
    }
    return latest;
}

export const MobileScope: ScopeService = {
    /**
   * Loads persisted pointers and reconciles against project/session lists.
   * 失败通道（错误通道迁移四期）：持久层 `Result` 失败沿返回值接力，调用方
   * （novel-master-context bootstrap / refreshScope）失败走错误屏或静默保持。
   */
    load: async (runtime: MobileNovelMasterRuntime): Promise<Result<MobileScopeSnapshot, AppError>> => {
        const currentProject = await runtime.state.getCurrentProjectId();
        if (!currentProject.ok) return Result.err(currentProject.error);
        let projectId = currentProject.value;
        const currentSession = await runtime.state.getCurrentSessionId();
        if (!currentSession.ok) return Result.err(currentSession.error);
        let sessionId = currentSession.value;

        const projects = await runtime.projects.list();
        if (projectId != null && !projects.some(p => p.id === projectId)) {
            projectId = undefined;
            await runtime.state.resetCurrentProjectId();
        }
        if (projectId == null && projects.length > 0) {
            const nextProjectId = projects[0]!.id;
            projectId = nextProjectId;
            await runtime.state.setCurrentProjectId(nextProjectId);
        }

        if (projectId == null) {
            if (sessionId != null) {
                await runtime.state.resetCurrentSessionId();
            }
            return Result.ok({projectId: undefined, sessionId: undefined});
        }

        const sessions = await runtime.sessions.listByProject(projectId);
        if (!sessions.ok) return Result.err(sessions.error);
        if (sessionId != null && !sessions.value.some(s => s.id === sessionId)) {
            sessionId = undefined;
            await runtime.state.resetCurrentSessionId();
        }
        if (sessionId == null && sessions.value.length > 0) {
            const latest = pickLatestSession(sessions.value);
            if (latest != null) {
                sessionId = latest.id;
                await runtime.state.setCurrentSessionId(latest.id);
            }
        }

        return Result.ok({projectId, sessionId});
    },

    /** 通知点按的目标校验：目标在在用列表内返回目标 id，不在返回 null（调用方走调和，不直接写指针）。 */
    resolveTapTarget: (targetId: string, aliveIds: ReadonlySet<string>): string | null => {
        return aliveIds.has(targetId) ? targetId : null;
    },

    /** Persists and returns updated project scope (clears session when project changes). */
    setMobileProject: async (runtime: MobileNovelMasterRuntime, projectId: string): Promise<Result<MobileScopeSnapshot, AppError>> => {
        await runtime.state.setCurrentProjectId(projectId);
        const sessions = await runtime.sessions.listByProject(projectId);
        if (!sessions.ok) return Result.err(sessions.error);
        const sessionId = pickLatestSession(sessions.value)?.id;
        if (sessionId != null) {
            await runtime.state.setCurrentSessionId(sessionId);
        } else {
            await runtime.state.resetCurrentSessionId();
        }
        return Result.ok({projectId, sessionId});
    },

    /** Persists session pointer for the current project. */
    setMobileSession: async (runtime: MobileNovelMasterRuntime, projectId: string, sessionId: string): Promise<MobileScopeSnapshot> => {
        await runtime.state.setCurrentProjectId(projectId);
        await runtime.state.setCurrentSessionId(sessionId);
        return {projectId, sessionId};
    },
} as const;
