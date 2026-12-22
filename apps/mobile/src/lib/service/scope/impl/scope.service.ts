/**
 * 手机端 scope 服务实现：Sync {@link PersistentState} project/session pointers with
 * in-memory scope。快照类型住 `@/lib/model/scope/mobile-scope-snapshot`，方法面见
 * `../port/scope.port.ts`。
 *
 * @module lib/service/scope/impl/scope.service
 */

import {Result, AppError} from '@novel-master/core/common';
import type { Session } from '@novel-master/core/model/session';
import {Container} from '@/lib/container';
import type {MobileScopeSnapshot} from '@/lib/model/scope/mobile-scope-snapshot';
import type {ScopeService as ScopeServicePort} from '../port/scope.port';

/** 回退落点：`updatedAtMs` 最大的在用会话；复制占位（`copyStatus` 非空）不作候选。 */
function pickLatestSession(sessions: readonly Session[]): Session | undefined {
    let latest: Session | undefined;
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

// nm-style: keep-public — spec：service 是调和面唯一出口（接口+类形态）；内联会把
// 指针调和编排搬进宿主 hook，破坏「页面 → service → repository」分层。
/** 手机端 scope 调和面；依赖为取值属性经登记表现取（Container.get）。 */
export class ScopeService implements ScopeServicePort {
    private get state() { return Container.get('state'); }
    private get projects() { return Container.get('projects'); }
    private get sessions() { return Container.get('sessions'); }

    /**
     * Loads persisted pointers and reconciles against project/session lists.
     * 失败通道（错误通道迁移四期）：持久层 `Result` 失败沿返回值接力，调用方
     * （novel-master-context bootstrap / refreshScope）失败走错误屏或静默保持。
     */
    async load(): Promise<Result<MobileScopeSnapshot, AppError>> {
        const currentProject = await this.state.getCurrentProjectId();
        if (!currentProject.ok) return Result.err(currentProject.error);
        let projectId = currentProject.value;
        const currentSession = await this.state.getCurrentSessionId();
        if (!currentSession.ok) return Result.err(currentSession.error);
        let sessionId = currentSession.value;

        const projects = await this.projects.list();
        if (!projects.ok) {
            return Result.err(projects.error);
        }
        const projectList = projects.value;
        if (projectId != null && !projectList.some(p => p.id === projectId)) {
            projectId = undefined;
            const resetProject = await this.state.resetCurrentProjectId();
            if (!resetProject.ok) {
                return Result.err(resetProject.error);
            }
        }
        if (projectId == null && projectList.length > 0) {
            const nextProjectId = projectList[0]!.id;
            projectId = nextProjectId;
            await this.state.setCurrentProjectId(nextProjectId);
        }

        if (projectId == null) {
            if (sessionId != null) {
                const resetSession = await this.state.resetCurrentSessionId();
                if (!resetSession.ok) {
                    return Result.err(resetSession.error);
                }
            }
            return Result.ok({projectId: undefined, sessionId: undefined});
        }

        const sessions = await this.sessions.queryByParams({projectId, parentSessionId: null});
        if (!sessions.ok) return Result.err(sessions.error);
        if (sessionId != null && !sessions.value.some(s => s.id === sessionId)) {
            sessionId = undefined;
            const resetSession = await this.state.resetCurrentSessionId();
            if (!resetSession.ok) {
                return Result.err(resetSession.error);
            }
        }
        if (sessionId == null && sessions.value.length > 0) {
            const latest = pickLatestSession(sessions.value);
            if (latest != null) {
                sessionId = latest.id;
                await this.state.setCurrentSessionId(latest.id);
            }
        }

        return Result.ok({projectId, sessionId});
    }

    /**
     * 通知点按的目标校验：目标在在用列表内返回目标 id，不在返回 null（调用方走调和，不直接写指针）。
     */
    // nm-style: keep-public — port 契约成员被 T-M4 测试块锁定（mobile-scope.manager.test.ts:119 直引断言目标校验语义）；删成员 = 删测试主语，任务纪律不许删测试/弱化断言。
    resolveTapTarget(targetId: string, aliveIds: ReadonlySet<string>): string | null {
        return aliveIds.has(targetId) ? targetId : null;
    }

    /** Persists and returns updated project scope (clears session when project changes). */
    // nm-style: keep-public — 调和面唯一出口（spec §3.2 行表 port 成员）：写指针前先列会话、择新回落、清会话指针的顺序编排，内联进宿主组件会把持久化调和策略散出 service 层。
    async setMobileProject(projectId: string): Promise<Result<MobileScopeSnapshot, AppError>> {
        await this.state.setCurrentProjectId(projectId);
        const sessions = await this.sessions.queryByParams({projectId, parentSessionId: null});
        if (!sessions.ok) return Result.err(sessions.error);
        const sessionId = pickLatestSession(sessions.value)?.id;
        if (sessionId != null) {
            await this.state.setCurrentSessionId(sessionId);
        } else {
            const resetSession = await this.state.resetCurrentSessionId();
            if (!resetSession.ok) {
                return Result.err(resetSession.error);
            }
        }
        return Result.ok({projectId, sessionId});
    }

    /** Persists session pointer for the current project. */
    async setMobileSession(projectId: string, sessionId: string): Promise<MobileScopeSnapshot> {
        await this.state.setCurrentProjectId(projectId);
        await this.state.setCurrentSessionId(sessionId);
        return {projectId, sessionId};
    }
}
