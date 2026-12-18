/**
 * Session Run State 仓储端口。
 *
 * @module domain/repo/session-run-state/session-run-state.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { SessionRunState, SessionRunStatus } from "@/api/model/session-run-state/session-run-state.js";

/**
 * `session_run_state` 持久化契约。
 *
 * @remarks
 * - {@link upsert} 为单行单主键 UPSERT，天然原子——不进事务、不做
 *   CoordinatedWrite，规避 tdbc 嵌套事务铁律。
 * - 删除方法（{@link deleteBySession}/{@link deleteByProject}）供
 *   会话/项目删除联动在删除事务内调用。
 */
export interface SessionRunStatePort {
    get(sessionId: string): Promise<Result<SessionRunState | null, AppError>>;

    /** 覆盖写该会话的行（不存在则插入）。 */
    upsert(state: SessionRunState): Promise<Result<void, AppError>>;

    /** 按状态扫描（如水合时 `['starting','running']` 一批、`['settled']` 一批）。 */
    listByStatuses(statuses: readonly SessionRunStatus[]): Promise<Result<SessionRunState[], AppError>>;

    /** 删除该会话的行，返回是否删到。 */
    deleteBySession(sessionId: string): Promise<Result<boolean, AppError>>;

    /** 批量删：整树软删时一次清掉。 */
    deleteBySessionIds(sessionIds: readonly string[]): Promise<Result<boolean, AppError>>;

    /** 删除该项目的全部行（项目删除级联），返回是否删到。 */
    deleteByProjectIds(projectIds: readonly string[]): Promise<Result<boolean, AppError>>;

    /** 该项目下处于 starting / running 的行数。 */
    countActiveByProjectIds(projectIds: readonly string[]): Promise<Result<number, AppError>>;

    /** 这批会话 id 里处于 starting / running 的行数（会话删除守卫的整树快路径）。 */
    /** 这些会话里还在 starting/running 的会话 id（删会话的忙碌守卫用，一次查出来就能报出是哪一个）。 */
    listActiveBySessionIds(sessionIds: readonly string[]): Promise<Result<string[], AppError>>;
}
