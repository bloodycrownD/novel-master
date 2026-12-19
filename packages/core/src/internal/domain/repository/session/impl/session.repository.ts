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
import { BaseRepository } from "../../common/base.repository.js";
import type { SessionChanges, SessionFilter, SessionPort, SessionQuery, SessionUpdateFilter } from "../port/session.port.js";
import { ChatSessionSql } from "@/internal/generated/sql/chat/chat_session.mapper.generated.js";

function rowToSession(row: Row): Session {
    // 列里的 JSON 只会由校验过的写口写入，这里只取字段，不再校验一遍。
    const agentConfigJson = JSON.parse(Coerce.nullableText(row.agent_config_json) ?? "{}") as { agentId?: unknown; modelId?: unknown };
    return new Session({
        id: String(row.id),
        projectId: String(row.project_id),
        title: Coerce.nullableText(row.title),
        parentSessionId: Coerce.nullableText(row.parent_session_id),
        createdAtMs: Number(row.created_at_ms),
        updatedAtMs: Number(row.updated_at_ms),
        deletedAtMs: row.deleted_at_ms == null ? null : Number(row.deleted_at_ms),
        agentConfig: typeof agentConfigJson.agentId === "string" ? { agentId: agentConfigJson.agentId, ...(typeof agentConfigJson.modelId === "string" ? { modelId: agentConfigJson.modelId } : {}) } : null,
        composerDraftJson: Coerce.nullableText(row.composer_draft_json),
        // 列值只有 NULL / 'copying' / 'failed'（写侧由 TS 类型约束），读侧断言收窄。
        copyStatus: Coerce.nullableText(row.copy_status) as Session["copyStatus"],
        copySourceSessionId: Coerce.nullableText(row.copy_source_session_id),
        copySourceSeq: row.copy_source_seq == null ? null : Number(row.copy_source_seq),
    });
}

function queryParams(query: SessionQuery): Record<string, unknown> {
    return {
        id: query.id,
        ids: query.ids,
        projectId: query.projectId,
        projectIds: query.projectIds,
        parentSessionId: query.parentSessionId,
        copyStatus: query.copyStatus,
        deleted: query.deleted,
    };
}

function hasChanges(changes: SessionChanges): boolean {
    return changes.title !== undefined || changes.agentConfigJson !== undefined || changes.composerDraftJson !== undefined || changes.copyStatus !== undefined || changes.deletedAtMs !== undefined || changes.updatedAtMs !== undefined;
}

function updateParams(id: string | undefined, ids: readonly string[] | undefined, changes: SessionChanges, filter?: SessionUpdateFilter): Record<string, unknown> {
    return {
        id,
        ids,
        title: changes.title,
        agentConfigJson: changes.agentConfigJson,
        composerDraftJson: changes.composerDraftJson,
        copyStatus: changes.copyStatus,
        deletedAtMs: changes.deletedAtMs,
        updatedAtMs: changes.updatedAtMs,
        deleted: filter?.deleted,
    };
}

/** TDBC-backed `chat_session` repository. */
export class SessionRepository extends BaseRepository implements SessionPort {
    constructor(tdbcTemplate: TdbcTemplate) {
        super(tdbcTemplate);
    }

    async queryByParams(query: SessionQuery): Promise<Result<Session[], AppError>> {
        if (query.ids?.length !== 0 && query.projectIds?.length !== 0) {
            const rows = await this.tdbcTemplate.query(ChatSessionSql.queryByParams, queryParams(query));
            return Result.ok(rows.map(rowToSession));
        }
        return Result.ok([]);
    }

    async queryById(id: string, filter?: SessionFilter): Promise<Result<Session | null, AppError>> {
        const rows = await this.tdbcTemplate.query(ChatSessionSql.queryByParams, queryParams({ ...filter, id }));
        return Result.ok(rows.length === 0 ? null : rowToSession(rows[0]!));
    }


    async count(query: SessionQuery): Promise<Result<number, AppError>> {
        if (query.ids?.length !== 0 && query.projectIds?.length !== 0) {
            const rows = await this.tdbcTemplate.query<{ cnt: number }>(ChatSessionSql.count, queryParams(query));
            return Result.ok(Number(rows[0]?.cnt ?? 0));
        }
        return Result.ok(0);
    }

    async insert(session: Session, agentConfigJson?: string | null): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(ChatSessionSql.insert, {
            id: session.id,
            projectId: session.projectId,
            title: session.title,
            parentSessionId: session.parentSessionId,
            createdAtMs: session.createdAtMs,
            updatedAtMs: session.updatedAtMs,
            deletedAtMs: session.deletedAtMs,
            copyStatus: session.copyStatus,
            copySourceSessionId: session.copySourceSessionId,
            copySourceSeq: session.copySourceSeq,
            agentConfigJson: agentConfigJson ?? null,
            composerDraftJson: session.composerDraftJson,
        });
        return Result.ok(undefined);
    }

    async updateById(id: string, changes: SessionChanges, filter?: SessionUpdateFilter): Promise<Result<boolean, AppError>> {
        if (hasChanges(changes)) {
            const result = await this.tdbcTemplate.execute(ChatSessionSql.updateById, updateParams(id, undefined, changes, filter));
            return Result.ok(result.changes > 0);
        }
        return Result.ok(false);
    }

    async updateByIds(ids: readonly string[], changes: SessionChanges, filter?: SessionUpdateFilter): Promise<Result<number, AppError>> {
        if (ids.length !== 0 && hasChanges(changes)) {
            const result = await this.tdbcTemplate.execute(ChatSessionSql.updateById, updateParams(undefined, ids, changes, filter));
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
