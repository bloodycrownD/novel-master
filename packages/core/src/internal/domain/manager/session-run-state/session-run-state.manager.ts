/**
 * Session run state 持久访问管理器（服务层不碰存储守卫清偿：api/service/session-run-state
 * 的仓储触碰收进本层，登记内部行 `sessionRunStateManager`，`SessionRunStateServiceImpl`
 * 逐方法转调；方法体逐字保留，仅依赖改取值属性取行——仓储按当代连接经内部行 repos
 * 现造缓存，仓储无状态，行为不变）。
 *
 * @module domain/manager/session-run-state/session-run-state.manager
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { SessionRunState, SessionRunStateSettleInput, SessionRunStatus } from "@/api/model/session-run-state/session-run-state.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { SqliteSessionRunStateRepository } from "@/internal/domain/repository/session-run-state/impl/sqlite-session-run-state.repository.js";

/** Session run state 持久访问（事务外取仓储统一经内部行 repos）。 */
export class SessionRunStateManager {
    private get repos() { return CoreContainer.get("repositoryManager"); }

    /** UPSERT 覆盖写该会话的行（不存在则插入）。 */
    async upsert(state: SessionRunState): Promise<Result<void, AppError>> {
        return this.repos.get(SqliteSessionRunStateRepository).upsert(state);
    }

    /**
     * 收尾写 settled 行：partial_text/partial_thinking/pending_children_json
     * 清空，仅保留 metrics 字段（覆盖 starting/running 行，终态子类型由
     * runtime 内存状态机负责，持久层统一存 `settled`）。
     */
    // nm-style: keep-public — 会话运行态落库收口：run 生命周期与测试消费，独立状态迁移单元。
    async settle(input: SessionRunStateSettleInput): Promise<Result<void, AppError>> {
        return this.repos.get(SqliteSessionRunStateRepository).upsert({...input, status: "settled", partialText: null, partialThinking: null, pendingChildrenJson: null});
    }

    /** 按状态扫描（全表小扫描，结果按 session_id 排序）。 */
    async listByStatuses(statuses: readonly SessionRunStatus[]): Promise<Result<SessionRunState[], AppError>> {
        return this.repos.get(SqliteSessionRunStateRepository).listByStatuses(statuses);
    }
}
