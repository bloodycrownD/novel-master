/**
 * 手机端 scope 服务端口：持久层项目/会话指针与内存 scope 的调和面。React 状态
 * 留在 novel-master-context，实现住 `impl/scope.service.ts`（MobileScope 常量对象，
 * 方法收 runtime——本域未进 ServiceFactory 装配，调用方直接 import）。
 */
import type {Result, AppError} from '@novel-master/core/common';
import type {MobileNovelMasterRuntime} from '../../manager/runtime.port';
import type {MobileScopeSnapshot} from '@/lib/model/scope/mobile-scope-snapshot';

export interface ScopeService {
    /**
     * Loads persisted pointers and reconciles against project/session lists.
     * 失败通道（错误通道迁移四期）：持久层 `Result` 失败沿返回值接力，调用方
     * （novel-master-context bootstrap / refreshScope）失败走错误屏或静默保持。
     */
    load(runtime: MobileNovelMasterRuntime): Promise<Result<MobileScopeSnapshot, AppError>>;

    /** 通知点按的目标校验：目标在在用列表内返回目标 id，不在返回 null（调用方走调和，不直接写指针）。 */
    resolveTapTarget(targetId: string, aliveIds: ReadonlySet<string>): string | null;

    /** Persists and returns updated project scope (clears session when project changes). */
    setMobileProject(runtime: MobileNovelMasterRuntime, projectId: string): Promise<Result<MobileScopeSnapshot, AppError>>;

    /** Persists session pointer for the current project. */
    setMobileSession(runtime: MobileNovelMasterRuntime, projectId: string, sessionId: string): Promise<MobileScopeSnapshot>;
}
