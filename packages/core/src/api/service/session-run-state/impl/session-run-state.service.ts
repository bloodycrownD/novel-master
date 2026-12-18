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

import type { SessionRunState, SessionRunStatus } from "@/api/model/session-run-state/session-run-state.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { SessionRunStateService } from "../port/session-run-state.port.js";
import { CoreContainer } from "@/api/registry/core-container.js";

export class SessionRunStateServiceImpl implements SessionRunStateService {
    /** 持久访问收进管理器内部行 `sessionRunStateManager`（服务层不碰存储守卫：api/service 零仓储触碰），本类按端口面逐方法转调。 */
    private get manager() { return CoreContainer.get("sessionRunStateManager"); }

    /** UPSERT 覆盖写该会话的行（不存在则插入）。 */
    upsert(state: SessionRunState): Promise<Result<void, AppError>> {
        return this.manager.upsert(state);
    }

    /** 按状态扫描（全表小扫描，结果按 session_id 排序）。 */
    listByStatuses(statuses: readonly SessionRunStatus[]): Promise<Result<SessionRunState[], AppError>> {
        return this.manager.listByStatuses(statuses);
    }
}
