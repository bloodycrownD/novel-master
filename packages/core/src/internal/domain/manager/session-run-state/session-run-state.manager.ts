/**
 * Session run state 持久访问管理器（服务层不碰存储守卫清偿：api/service/session-run-state
 * 的仓储触碰收进本层，登记内部行 `sessionRunStateManager`，`SessionRunStateServiceImpl`
 * 逐方法转调。仓储行在事务内绑事务连接、事务外绑根连接。
 *
 * @module domain/manager/session-run-state/session-run-state.manager
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { SessionRunState, SessionRunStatus } from "@/api/model/session-run-state/session-run-state.js";
import { CoreContainer } from "@/api/registry/core-container.js";

/** Session run state 持久访问（取仓储统一经具名行 sessionRunStateRepository）。 */
export class SessionRunStateManager {
    private get sessionRunStateRepository() { return CoreContainer.get("sessionRunStateRepository"); }

    /** UPSERT 覆盖写该会话的行（不存在则插入）。 */
    async upsert(state: SessionRunState): Promise<Result<void, AppError>> {
        return this.sessionRunStateRepository.upsert(state);
    }

    /** 按状态扫描（全表小扫描，结果按 session_id 排序）。 */
    async listByStatuses(statuses: readonly SessionRunStatus[]): Promise<Result<SessionRunState[], AppError>> {
        return this.sessionRunStateRepository.listByStatuses(statuses);
    }
}
