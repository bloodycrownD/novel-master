/**
 * SQLite Session Run State 仓储。
 *
 * @module domain/repo/session-run-state/sqlite-session-run-state.repository
 */

import type { Row } from "@/api/driver/tdbc.js";
import { SessionRunStateSql } from "@/internal/generated/sql/session-run-state/session_run_state.mapper.generated.js";
import { BaseRepository } from "../../common/base.repository.js";
import { Coerce } from "@/api/common/util/coerce.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { SessionRunState, SessionRunStatus } from "@/api/model/session-run-state/session-run-state.js";
import type { SessionRunStatePort } from "../port/session-run-state.port.js";

function rowToState(row: Row): SessionRunState {
    return {
        sessionId: String(row.session_id),
        projectId: String(row.project_id),
        runId: String(row.run_id),
        status: String(row.status) as SessionRunStatus,
        startedAtMs: Number(row.started_at_ms),
        textChars: Number(row.text_chars),
        thinkingChars: Number(row.thinking_chars),
        completionTokens: Number(row.completion_tokens ?? 0),
        // token_source 列收窄：仅认 usage/heuristic，脏值/缺省回退 heuristic。
        tokenSource: row.token_source === "usage" ? "usage" : "heuristic",
        partialText: Coerce.nullableText(row.partial_text),
        partialThinking: Coerce.nullableText(row.partial_thinking),
        pendingChildrenJson: Coerce.nullableText(row.pending_children_json),
        updatedAtMs: Number(row.updated_at_ms),
    };
}

/**
 * 基于 TDBC 的 `session_run_state` 仓储。
 *
 * 所有写路径均为单语句 UPSERT/DELETE（天然原子），调用方无需包事务；
 * 需要与其它表同事务清理时（删除联动）也可安全地在事务连接上调用。
 */
export class SqliteSessionRunStateRepository extends BaseRepository implements SessionRunStatePort {
    async get(sessionId: string): Promise<Result<SessionRunState | null, AppError>> {
        const rows = await this.tdbcTemplate.query(SessionRunStateSql.get, { sessionId });
        if (rows.length === 0) {
            return Result.ok(null);
        }
        return Result.ok(rowToState(rows[0]!));
    }

    async upsert(state: SessionRunState): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(SessionRunStateSql.upsert, { ...state });
        return Result.ok(undefined);
    }

    async listByStatuses(statuses: readonly SessionRunStatus[]): Promise<Result<SessionRunState[], AppError>> {
        const unique = [...new Set(statuses)];
        if (unique.length === 0) {
            return Result.ok([]);
        }
        const rows = await this.tdbcTemplate.query(SessionRunStateSql.listByStatuses, { statuses: unique });
        return Result.ok(rows.map(rowToState));
    }

    async deleteBySession(sessionId: string): Promise<Result<boolean, AppError>> {
        const result = await this.tdbcTemplate.execute(SessionRunStateSql.deleteBySession, { sessionId });
        return Result.ok(result.changes > 0);
    }

    async deleteBySessionIds(sessionIds: readonly string[]): Promise<Result<boolean, AppError>> {
        const result = await this.tdbcTemplate.execute(SessionRunStateSql.deleteBySessionIds, { sessionIds });
        return Result.ok(result.changes > 0);
    }

    async deleteByProjectIds(projectIds: readonly string[]): Promise<Result<boolean, AppError>> {
        const result = await this.tdbcTemplate.execute(SessionRunStateSql.deleteByProjectIds, { projectIds });
        return Result.ok(result.changes > 0);
    }

    async countActiveByProjectIds(projectIds: readonly string[]): Promise<Result<number, AppError>> {
        const rows = await this.tdbcTemplate.query<{ cnt: number }>(SessionRunStateSql.countActiveByProjectIds, { projectIds });
        return Result.ok(Number(rows[0]?.cnt ?? 0));
    }

    async listActiveBySessionIds(sessionIds: readonly string[]): Promise<Result<string[], AppError>> {
        if (sessionIds.length === 0) {
            return Result.ok([]);
        }
        const rows = await this.tdbcTemplate.query<{ session_id: string }>(SessionRunStateSql.listActiveBySessionIds, { sessionIds });
        return Result.ok(rows.map((row) => String(row.session_id)));
    }
}
