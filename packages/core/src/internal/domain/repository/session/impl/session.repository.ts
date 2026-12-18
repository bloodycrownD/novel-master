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
import { Session, type SessionCopyStatus } from "@/api/model/session/session.js";
import { BaseRepository } from "../../common/base.repository.js";
import type { SessionChanges, SessionPort } from "../port/session.port.js";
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
        // 列值只有 NULL / 'copying' / 'failed'（写侧由 TS 类型约束），读侧断言收窄。
        copyStatus: Coerce.nullableText(row.copy_status) as Session["copyStatus"],
        copySourceSessionId: Coerce.nullableText(row.copy_source_session_id),
        copySourceSeq: row.copy_source_seq == null ? null : Number(row.copy_source_seq),
    });
}

/** TDBC-backed `chat_session` repository. */
export class SessionRepository extends BaseRepository implements SessionPort {
    constructor(tdbcTemplate: TdbcTemplate) {
        super(tdbcTemplate);
    }

    async findById(id: string): Promise<Result<Session | null, AppError>> {
        const rows = await this.tdbcTemplate.query(ChatSessionSql.findById, { id });
        return Result.ok(rows.length === 0 ? null : rowToSession(rows[0]!));
    }

    /** 智能体配置随会话行同一条 INSERT 落库；没给时这一列留空。 */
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
        });
        return Result.ok(undefined);
    }

    async delete(id: string): Promise<Result<boolean, AppError>> {
        const result = await this.tdbcTemplate.execute(ChatSessionSql.delete, { id });
        return Result.ok(result.changes > 0);
    }
    async findAliveById(id: string): Promise<Result<Session | null, AppError>> {
        const rows = await this.tdbcTemplate.query(ChatSessionSql.findAliveById, { id });
        return Result.ok(rows.length === 0 ? null : rowToSession(rows[0]!));
    }

    async listByProject(projectId: string): Promise<Result<Session[], AppError>> {
        const rows = await this.tdbcTemplate.query(ChatSessionSql.listByProject, { projectId });
        return Result.ok(rows.map(rowToSession));
    }

    async listByParentSession(parentSessionId: string): Promise<Result<Session[], AppError>> {
        const rows = await this.tdbcTemplate.query(ChatSessionSql.listByParentSession, { parentSessionId });
        return Result.ok(rows.map(rowToSession));
    }

    async listAllByProject(projectIds: readonly string[]): Promise<Result<Session[], AppError>> {
        const rows = await this.tdbcTemplate.query(ChatSessionSql.listAllByProject, { projectIds });
        return Result.ok(rows.map(rowToSession));
    }

    /** nm-style: keep-public — SessionPort 端口方法；session.service 单点调用。 */
    async listAllByParentSession(parentSessionId: string): Promise<Result<Session[], AppError>> {
        const rows = await this.tdbcTemplate.query(ChatSessionSql.listAllByParentSession, { parentSessionId });
        return Result.ok(rows.map(rowToSession));
    }

    async countAlive(ids: readonly string[]): Promise<Result<number, AppError>> {
        const rows = await this.tdbcTemplate.query<{ cnt: number }>(ChatSessionSql.countAlive, { ids });
        return Result.ok(Number(rows[0]?.cnt ?? 0));
    }

    async isDeleted(id: string): Promise<Result<boolean, AppError>> {
        const rows = await this.tdbcTemplate.query(ChatSessionSql.isDeleted, { id });
        return Result.ok(rows.length > 0);
    }

    async markDeleted(ids: readonly string[], deletedAtMs: number): Promise<Result<number, AppError>> {
        const result = await this.tdbcTemplate.execute(ChatSessionSql.markDeleted, { ids, deletedAtMs });
        return Result.ok(result.changes);
    }

    async listDeleted(): Promise<Result<Session[], AppError>> {
        const rows = await this.tdbcTemplate.query(ChatSessionSql.listDeleted, {});
        return Result.ok(rows.map(rowToSession));
    }

    /** nm-style: keep-public — SessionPort 端口方法；checkpoint-backfill 任务单点调用。 */
    async listAlive(): Promise<Result<ReadonlyArray<{ id: string; projectId: string }>, AppError>> {
        const rows = await this.tdbcTemplate.query<{ id: string; project_id: string }>(ChatSessionSql.listAlive, {});
        return Result.ok(rows.map((row) => ({ id: String(row.id), projectId: String(row.project_id) })));
    }

    async listByCopyStatus(status: SessionCopyStatus): Promise<Result<Session[], AppError>> {
        const rows = await this.tdbcTemplate.query(ChatSessionSql.listByCopyStatus, { status });
        return Result.ok(rows.map(rowToSession));
    }

    async deleteByProject(projectId: string): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(ChatSessionSql.deleteByProject, { projectId });
        return Result.ok(undefined);
    }

    async getComposerDraftJson(id: string): Promise<Result<string | null, AppError>> {
        const rows = await this.tdbcTemplate.query(ChatSessionSql.getComposerDraftJson, { id });
        return Result.ok(rows.length === 0 ? null : Coerce.nullableText(rows[0]!.composer_draft_json));
    }

    async getSessionAgentConfig(id: string): Promise<Result<string | null, AppError>> {
        const rows = await this.tdbcTemplate.query(ChatSessionSql.getSessionAgentConfig, { id });
        return Result.ok(rows.length === 0 ? null : Coerce.nullableText(rows[0]!.agent_config_json));
    }

    /** 只写给了的字段，一个字段一条语句：title 与 agentConfigJson 连带写 updated_at_ms；copyStatus 为 null 走清复制态；只给 updatedAtMs 就只触碰活动时间。 */
    async update(id: string, changes: SessionChanges): Promise<Result<boolean, AppError>> {
        const { updatedAtMs } = changes;
        const title = changes.title === undefined ? 0 : (await this.tdbcTemplate.execute(ChatSessionSql.updateTitle, { id, title: changes.title, updatedAtMs })).changes;
        const agentConfig = changes.agentConfigJson === undefined ? 0 : (await this.tdbcTemplate.execute(ChatSessionSql.setSessionAgentConfig, { id, agentConfigJson: changes.agentConfigJson, updatedAtMs })).changes;
        const composerDraft = changes.composerDraftJson === undefined ? 0 : (await this.tdbcTemplate.execute(ChatSessionSql.setComposerDraftJson, { id, draftJson: changes.composerDraftJson })).changes;
        const copy = changes.copyStatus === undefined ? 0 : (await this.tdbcTemplate.execute(changes.copyStatus == null ? ChatSessionSql.clearCopyState : ChatSessionSql.setCopyStatus, { id, status: changes.copyStatus })).changes;
        const touched = changes.title === undefined && changes.agentConfigJson === undefined && changes.updatedAtMs !== undefined ? (await this.tdbcTemplate.execute(ChatSessionSql.touchUpdatedAt, { id, updatedAtMs })).changes : 0;
        return Result.ok(title + agentConfig + composerDraft + copy + touched > 0);
    }
}
