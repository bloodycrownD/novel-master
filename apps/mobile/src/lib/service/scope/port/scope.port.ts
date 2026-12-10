/**
 * 手机端 scope 服务端口：持久层项目/会话指针与内存 scope 的调和面。React 状态
 * 留在 novel-master-context，实现住 `impl/scope.service.ts`（`ScopeService` 类，
 * spec §5.5 改类；实例经登记表 `Services.get('scope')` 取用）。
 */
import type {ProjectService, SessionService} from '@novel-master/core/service/chat';
import type {PersistentState} from '@novel-master/core/service/persistent-state';
import type {Result, AppError} from '@novel-master/core/common';
import type {MobileScopeSnapshot} from '@/lib/model/scope/mobile-scope-snapshot';

/** 调和面依赖：持久层指针 + core 项目/会话清单（成员名 = 登记表条目名）。 */
export interface ScopeServiceDeps {
    readonly state: PersistentState;
    readonly projects: ProjectService;
    readonly sessions: SessionService;
}

export interface ScopeService {
    /**
     * Loads persisted pointers and reconciles against project/session lists.
     * 失败通道（错误通道迁移四期）：持久层 `Result` 失败沿返回值接力，调用方
     * （novel-master-context bootstrap / refreshScope）失败走错误屏或静默保持。
     */
    load(): Promise<Result<MobileScopeSnapshot, AppError>>;

    /** 通知点按的目标校验：目标在在用列表内返回目标 id，不在返回 null（调用方走调和，不直接写指针）。 */
    resolveTapTarget(targetId: string, aliveIds: ReadonlySet<string>): string | null;

    /** Persists and returns updated project scope (clears session when project changes). */
    setMobileProject(projectId: string): Promise<Result<MobileScopeSnapshot, AppError>>;

    /** Persists session pointer for the current project. */
    setMobileSession(projectId: string, sessionId: string): Promise<MobileScopeSnapshot>;
}
