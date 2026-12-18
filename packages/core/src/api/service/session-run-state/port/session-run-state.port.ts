/**
 * Session Run State 应用服务端口。
 *
 * @module api/service/session-run-state/port/session-run-state.port
 */

import type {
    SessionRunState,
    SessionRunStateSettleInput,
    SessionRunStatus,
} from "@/api/model/session-run-state/session-run-state.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";

/** {@link SessionRunStateService.settle} 的 metrics 输入（不含 partial 字段）；数据类型真源在 `api/model/session-run-state`，本端口同名转出。 */
export type { SessionRunStateSettleInput };

/**
 * 会话 run 状态的持久层服务（`session_run_state` 表，每会话单行）。
 *
 * @remarks
 * - {@link upsert} 为单行单主键 UPSERT，天然原子——不进事务、
 *   不做 CoordinatedWrite；写通侧节流合并后调这里全量覆盖写。
 * - {@link listByStatuses} 供水合：`['starting','running']` 一批建 interrupted
 *   单元、`['settled']` 一批回填「上次生成」metrics 投影。
 * - fork / copy 会话**不**复制本表行。
 */
export interface SessionRunStateService {
    /** UPSERT 覆盖写该会话的行（不存在则插入）。 */
    upsert(state: SessionRunState): Promise<Result<void, AppError>>;

    /** 按状态扫描（全表小扫描，结果按 session_id 排序）。 */
    listByStatuses(
        statuses: readonly SessionRunStatus[]
    ): Promise<Result<SessionRunState[], AppError>>;
}
