/**
 * 会话仓储端口。
 *
 * @module domain/repo/session/session.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { Session } from "@/api/model/session/session.js";
import type { SessionQuery } from "@/internal/domain/model/session/session.js";
import type { SessionRunState } from "@/api/model/session-run-state/session-run-state.js";

/** 按 id 查询时附带的过滤条件（id 由 queryById 的第一个参数给出）。 */
export type SessionFilter = Omit<SessionQuery, "id" | "ids">;

/** 会话行的选择性更新：调用方逐个字段填，填了哪个就写哪个。 */
export interface SessionChanges {
    title?: string;
    agentId?: string | null;
    modelId?: string | null;
    deletedAtMs?: number;
    updatedAtMs?: number;
    /** 本次/上次运行状态快照；传 null 清空。写入只改 run_state 列，不碰 updated_at_ms。 */
    runState?: SessionRunState | null;
}

/** 更新的条件参数：deleted 与查询同义，false 只改未删除行，true 只改已删除行。 */
export type SessionUpdateFilter = Pick<SessionQuery, "deleted">;

/** `chat_session` 表的读写。 */
export interface SessionPort {
    /** 按条件列会话行，按 created_at_ms 升序；条件都可省略。 */
    queryByParams(query: SessionQuery): Promise<Result<Session[], AppError>>;

    /** 按 id 取一行；不存在或条件不匹配返回 null。 */
    queryById(id: string, filter?: SessionFilter): Promise<Result<Session | null, AppError>>;

    /** 按 id 批量取行；不存在的 id 不在结果中。 */

    /** 按条件计数。 */
    count(query: SessionQuery): Promise<Result<number, AppError>>;

    /** 插入一行；agentId / modelId 直接写进 agent_id / model_id 两列。 */
    insert(session: Session): Promise<Result<void, AppError>>;

    /** 按 id 选择性更新：给了哪个字段就写哪个；返回是否改到行。 */
    updateById(id: string, changes: SessionChanges, filter?: SessionUpdateFilter): Promise<Result<boolean, AppError>>;

    /** 按 id 批量选择性更新：给了哪个字段就写哪个；返回改到的行数。 */
    updateByIds(ids: readonly string[], changes: SessionChanges, filter?: SessionUpdateFilter): Promise<Result<number, AppError>>;

    /** 按 id 删除一行；返回是否删到行。 */
    deleteById(id: string): Promise<Result<boolean, AppError>>;

    /** 删除某项目下的全部会话行。 */
    deleteByProject(projectId: string): Promise<Result<void, AppError>>;
}
