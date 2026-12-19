/**
 * 会话仓储端口。
 *
 * @module domain/repo/session/session.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { Session, SessionCopyStatus } from "@/api/model/session/session.js";

/** 会话行查询条件：字段都可省略，传了才作为 WHERE 条件。 */
export interface SessionQuery {
    readonly id?: string;
    readonly ids?: readonly string[];
    readonly projectId?: string;
    readonly projectIds?: readonly string[];
    /** null 只取顶层会话（parent_session_id IS NULL）；字符串取指定父会话的子会话；省略不筛。 */
    readonly parentSessionId?: string | null;
    readonly copyStatus?: SessionCopyStatus;
    /** true 只看已标记删除的行；false 只看未标记删除的行；省略全部。 */
    readonly deleted?: boolean;
}

/** 按 id 查询时附带的过滤条件（id 由 queryById 的第一个参数给出）。 */
export type SessionFilter = Omit<SessionQuery, "id" | "ids">;

/** 会话行的选择性更新：给了哪个字段就写哪个。 */
export interface SessionChanges {
    readonly title?: string;
    readonly agentConfigJson?: string | null;
    readonly composerDraftJson?: string | null;
    /** null 清空复制态三列（copy_status / copy_source_session_id / copy_source_seq）。 */
    readonly copyStatus?: SessionCopyStatus | null;
    readonly deletedAtMs?: number;
    readonly updatedAtMs?: number;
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

    /** 插入一行；agentConfigJson 给了就写进 agent_config_json 列。 */
    insert(session: Session, agentConfigJson?: string | null): Promise<Result<void, AppError>>;

    /** 按 id 选择性更新：给了哪个字段就写哪个；返回是否改到行。 */
    updateById(id: string, changes: SessionChanges, filter?: SessionUpdateFilter): Promise<Result<boolean, AppError>>;

    /** 按 id 批量选择性更新：给了哪个字段就写哪个；返回改到的行数。 */
    updateByIds(ids: readonly string[], changes: SessionChanges, filter?: SessionUpdateFilter): Promise<Result<number, AppError>>;

    /** 按 id 删除一行；返回是否删到行。 */
    deleteById(id: string): Promise<Result<boolean, AppError>>;

    /** 删除某项目下的全部会话行。 */
    deleteByProject(projectId: string): Promise<Result<void, AppError>>;
}
