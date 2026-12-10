/**
 * Session Run State 持久层服务（service-rules §5.1 伪出口转真：原
 * `createSessionRunStateService` 内联对象字面量改类；`SessionRunStateService`
 * 方法面逐字保留——upsert/settle/listByStatuses）。
 *
 * `settle` 按端口契约写入 settled 行并清空 partial 字段，其余方法原样转发
 * `SqliteSessionRunStateRepository`。装配经
 * `api/factory/session-run-state/create-session-run-state-service.ts`
 * （工厂只返回服务接口）。
 *
 * run 单元的受理/状态机/写通/水合编排住 manager 层
 * （internal/domain/manager/session-run-state/，R14），由 AgentTurnService
 * 扩员转调——本服务只承载 `session_run_state` 持久化面（每会话单行 UPSERT）。
 *
 * @module service/session-run-state/impl/session-run-state.service
 */

import type { SessionRunState, SessionRunStateSettleInput, SessionRunStatus } from "@/api/model/session-run-state/session-run-state.js";
import type { SessionRunStateService } from "../port/session-run-state.port.js";
import { SqliteSessionRunStateRepository } from "@/internal/domain/repo/session-run-state/impl/sqlite-session-run-state.repository.js";

export class SessionRunStateServiceImpl implements SessionRunStateService {
    private readonly repo: SqliteSessionRunStateRepository;

    constructor(repo: SqliteSessionRunStateRepository) {
        this.repo = repo;
    }

    /** UPSERT 覆盖写该会话的行（不存在则插入）。 */
    async upsert(state: SessionRunState): Promise<void> {
        await this.repo.upsert(state);
    }

    /**
     * 收尾写 settled 行：partial_text/partial_thinking/pending_children_json
     * 清空，仅保留 metrics 字段（覆盖 starting/running 行，终态子类型由
     * runtime 内存状态机负责，持久层统一存 `settled`）。
     */
    async settle(input: SessionRunStateSettleInput): Promise<void> {
        await this.repo.upsert({...input, status: "settled", partialText: null, partialThinking: null, pendingChildrenJson: null});
    }

    /** 按状态扫描（全表小扫描，结果按 session_id 排序）。 */
    async listByStatuses(statuses: readonly SessionRunStatus[]): Promise<SessionRunState[]> {
        return this.repo.listByStatuses(statuses);
    }
}
