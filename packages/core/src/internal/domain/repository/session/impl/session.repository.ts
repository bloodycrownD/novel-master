/**
 * 会话仓储实现。
 *
 * @module domain/repo/session/session.repository
 */

import type { Row } from "@/api/driver/tdbc.js";
import type { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { Coerce } from "@/api/common/util/coerce.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Session } from "@/api/model/session/session.js";
import type { SessionRunState } from "@/api/model/session-run-state/session-run-state.js";
import { BaseRepository } from "../../common/base.repository.js";
import type { SessionQuery } from "@/internal/domain/model/session/session.js";
import type { SessionChanges, SessionFilter, SessionPort, SessionUpdateFilter } from "../port/session.port.js";
import { ChatSessionSql } from "@/internal/generated/sql/chat/chat_session.mapper.generated.js";

class SessionRow {
    static toSession(row: Row): Session {
        let runState: SessionRunState | null = null;
        if (row.run_state != null && row.run_state !== "") {
            try {
                const parsed: unknown = JSON.parse(String(row.run_state));
                if (parsed != null && typeof parsed === "object") {
                    const value = parsed as Record<string, unknown>;
                    if (value.status === "starting" || value.status === "running" || value.status === "settled") {
                        const numberOrZero = (input: unknown): number => typeof input === "number" && Number.isFinite(input) ? input : 0;
                        let finalRate: string | null | undefined;
                        if (typeof value.finalRate === "string") {
                            finalRate = value.finalRate;
                        } else if (value.finalRate === null) {
                            finalRate = null;
                        }
                        runState = {
                            status: value.status,
                            runId: typeof value.runId === "string" ? value.runId : "",
                            startedAtMs: numberOrZero(value.startedAtMs),
                            textChars: numberOrZero(value.textChars),
                            thinkingChars: numberOrZero(value.thinkingChars),
                            completionTokens: numberOrZero(value.completionTokens),
                            tokenSource: value.tokenSource === "usage" ? "usage" : "heuristic",
                            updatedAtMs: numberOrZero(value.updatedAtMs),
                            ...(finalRate !== undefined ? { finalRate } : {}),
                        };
                    }
                }
            } catch {
                runState = null;
            }
        }
        return new Session({
            id: String(row.id),
            projectId: String(row.project_id),
            title: Coerce.nullableText(row.title),
            parentSessionId: Coerce.nullableText(row.parent_session_id),
            createdAtMs: Number(row.created_at_ms),
            updatedAtMs: Number(row.updated_at_ms),
            deletedAtMs: row.deleted_at_ms == null ? null : Number(row.deleted_at_ms),
            agentId: Coerce.nullableText(row.agent_id),
            modelId: Coerce.nullableText(row.model_id),
            runState,
        });
    }

    static encodeRunState(runState: SessionRunState | null | undefined): string | null | undefined {
        if (runState === undefined) {
            return undefined;
        }
        return runState == null ? null : JSON.stringify(runState);
    }
}

class SessionQueryParams {
    [key: string]: unknown;
    readonly id: SessionQuery["id"];
    readonly ids: SessionQuery["ids"];
    readonly projectId: SessionQuery["projectId"];
    readonly projectIds: SessionQuery["projectIds"];
    readonly parentSessionId: SessionQuery["parentSessionId"];
    readonly deleted: SessionQuery["deleted"];
    readonly runStatuses: SessionQuery["runStatuses"];

    constructor(query: SessionQuery) {
        this.id = query.id;
        this.ids = query.ids;
        this.projectId = query.projectId;
        this.projectIds = query.projectIds;
        this.parentSessionId = query.parentSessionId;
        this.deleted = query.deleted;
        this.runStatuses = query.runStatuses;
    }
}

class SessionUpdateParams {
    [key: string]: unknown;
    readonly id: string | undefined;
    readonly ids: readonly string[] | undefined;
    readonly title: SessionChanges["title"];
    readonly agentId: SessionChanges["agentId"];
    readonly modelId: SessionChanges["modelId"];
    readonly deletedAtMs: SessionChanges["deletedAtMs"];
    readonly updatedAtMs: SessionChanges["updatedAtMs"];
    readonly runState: string | null | undefined;
    readonly deleted: SessionUpdateFilter["deleted"];

    constructor(id: string | undefined, ids: readonly string[] | undefined, changes: SessionChanges, filter?: SessionUpdateFilter) {
        this.id = id;
        this.ids = ids;
        this.title = changes.title;
        this.agentId = changes.agentId;
        this.modelId = changes.modelId;
        this.deletedAtMs = changes.deletedAtMs;
        this.updatedAtMs = changes.updatedAtMs;
        this.runState = SessionRow.encodeRunState(changes.runState);
        this.deleted = filter?.deleted;
    }
}

function hasChanges(changes: SessionChanges): boolean {
    return changes.title !== undefined || changes.agentId !== undefined || changes.modelId !== undefined || changes.deletedAtMs !== undefined || changes.updatedAtMs !== undefined || changes.runState !== undefined;
}

/** TDBC-backed `chat_session` repository. */
export class SessionRepository extends BaseRepository implements SessionPort {
    constructor(tdbcTemplate: TdbcTemplate) {
        super(tdbcTemplate);
    }

    async queryByParams(query: SessionQuery): Promise<Result<Session[], AppError>> {
        if (query.ids?.length !== 0 && query.projectIds?.length !== 0) {
            const rows = await this.tdbcTemplate.query(ChatSessionSql.queryByParams, new SessionQueryParams(query));
            return Result.ok(rows.map(SessionRow.toSession));
        }
        return Result.ok([]);
    }

    async queryById(id: string, filter?: SessionFilter): Promise<Result<Session | null, AppError>> {
        const rows = await this.tdbcTemplate.query(ChatSessionSql.queryByParams, new SessionQueryParams({ ...filter, id }));
        return Result.ok(rows.length === 0 ? null : SessionRow.toSession(rows[0]!));
    }


    async count(query: SessionQuery): Promise<Result<number, AppError>> {
        if (query.ids?.length !== 0 && query.projectIds?.length !== 0) {
            const rows = await this.tdbcTemplate.query<{ cnt: number }>(ChatSessionSql.count, new SessionQueryParams(query));
            return Result.ok(Number(rows[0]?.cnt ?? 0));
        }
        return Result.ok(0);
    }

    async insert(session: Session): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(ChatSessionSql.insert, {
            id: session.id,
            projectId: session.projectId,
            title: session.title,
            parentSessionId: session.parentSessionId,
            createdAtMs: session.createdAtMs,
            updatedAtMs: session.updatedAtMs,
            deletedAtMs: session.deletedAtMs,
            agentId: session.agentId,
            modelId: session.modelId,
            runState: SessionRow.encodeRunState(session.runState),
        });
        return Result.ok(undefined);
    }

    async updateById(id: string, changes: SessionChanges, filter?: SessionUpdateFilter): Promise<Result<boolean, AppError>> {
        if (hasChanges(changes)) {
            const result = await this.tdbcTemplate.execute(ChatSessionSql.updateById, new SessionUpdateParams(id, undefined, changes, filter));
            return Result.ok(result.changes > 0);
        }
        return Result.ok(false);
    }

    async updateByIds(ids: readonly string[], changes: SessionChanges, filter?: SessionUpdateFilter): Promise<Result<number, AppError>> {
        if (ids.length !== 0 && hasChanges(changes)) {
            const result = await this.tdbcTemplate.execute(ChatSessionSql.updateById, new SessionUpdateParams(undefined, ids, changes, filter));
            return Result.ok(result.changes);
        }
        return Result.ok(0);
    }

    async deleteById(id: string): Promise<Result<boolean, AppError>> {
        const result = await this.tdbcTemplate.execute(ChatSessionSql.deleteById, { id });
        return Result.ok(result.changes > 0);
    }

    async deleteByProject(projectId: string): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(ChatSessionSql.deleteByProject, { projectId });
        return Result.ok(undefined);
    }
}
