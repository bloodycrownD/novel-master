/**
 * SQLite Session Run State 仓储（SqlTemplateParser）。
 *
 * @module domain/repo/session-run-state/sqlite-session-run-state.repository
 */

import type { TdbcConnection, Row } from "@/api/driver/tdbc.js";
import { SqlTemplateParser } from "@/internal/infra/sql-template/index.js";
import { SessionRunStateSql } from "@/internal/generated/sql/session-run-state/session_run_state.mapper.generated.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/template-helper.js";
import { Coerce } from "@/api/common/coerce.js";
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
export class SqliteSessionRunStateRepository implements SessionRunStatePort {
    private readonly parser = new SqlTemplateParser();

    constructor(private readonly conn: TdbcConnection) {}

    async get(sessionId: string): Promise<SessionRunState | null> {
        const rows = await TdbcTemplate.query(this.conn, this.parser, SessionRunStateSql.get, { sessionId });
        if (rows.length === 0) {
            return null;
        }
        return rowToState(rows[0]!);
    }

    async upsert(state: SessionRunState): Promise<void> {
        await TdbcTemplate.execute(this.conn, this.parser, SessionRunStateSql.upsert, { ...state });
    }

    async listByStatuses(statuses: readonly SessionRunStatus[]): Promise<SessionRunState[]> {
        const unique = [...new Set(statuses)];
        if (unique.length === 0) {
            return [];
        }
        const rows = await TdbcTemplate.query(this.conn, this.parser, SessionRunStateSql.listByStatuses, { statuses: unique });
        return rows.map(rowToState);
    }

    async deleteBySession(sessionId: string): Promise<boolean> {
        const result = await TdbcTemplate.execute(this.conn, this.parser, SessionRunStateSql.deleteBySession, { sessionId });
        return result.changes > 0;
    }

    async deleteBySessionIds(sessionIds: readonly string[]): Promise<boolean> {
        const result = await TdbcTemplate.execute(this.conn, this.parser, SessionRunStateSql.deleteBySessionIds, { sessionIds });
        return result.changes > 0;
    }

    async deleteByProjectIds(projectIds: readonly string[]): Promise<boolean> {
        const result = await TdbcTemplate.execute(this.conn, this.parser, SessionRunStateSql.deleteByProjectIds, { projectIds });
        return result.changes > 0;
    }

    async countActiveByProjectIds(projectIds: readonly string[]): Promise<number> {
        const rows = await TdbcTemplate.query<{ cnt: number }>(this.conn, this.parser, SessionRunStateSql.countActiveByProjectIds, { projectIds });
        return Number(rows[0]?.cnt ?? 0);
    }

    async listActiveBySessionIds(sessionIds: readonly string[]): Promise<string[]> {
        if (sessionIds.length === 0) {
            return [];
        }
        const rows = await TdbcTemplate.query<{ session_id: string }>(this.conn, this.parser, SessionRunStateSql.listActiveBySessionIds, { sessionIds });
        return rows.map((row) => String(row.session_id));
    }
}
