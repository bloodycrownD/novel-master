/**
 * 会话仓储实现。
 *
 * @module domain/repo/session/session.repository
 */

import type { TdbcConnection, Row } from "@/api/driver/tdbc.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/template-helper.js";
import { Coerce } from "@/api/common/coerce.js";
import { Session, type SessionCopyStatus } from "@/api/model/session/session.js";
import type { SessionAgentConfig } from "@/api/model/chat/session-agent-config.js";
import type { SessionChanges, SessionPort } from "../port/session.port.js";
import { BaseSqliteChatRepository } from "../../chat/impl/base-sqlite-chat.repository.js";
import { ChatSessionSql } from "@/internal/generated/sql/chat/chat_session.mapper.generated.js";

/** 列里的 JSON 只会由校验过的写口写入，这里只取字段，不再校验一遍。 */
function parseAgentConfig(json: string | null): SessionAgentConfig | null {
    const parsed = JSON.parse(json ?? "{}") as { agentId?: unknown; modelId?: unknown };
    return typeof parsed.agentId === "string" ? { agentId: parsed.agentId, ...(typeof parsed.modelId === "string" ? { modelId: parsed.modelId } : {}) } : null;
}

function rowToSession(row: Row): Session {
    return new Session({
        id: String(row.id),
        projectId: String(row.project_id),
        title: Coerce.nullableText(row.title),
        parentSessionId: Coerce.nullableText(row.parent_session_id),
        createdAtMs: Number(row.created_at_ms),
        updatedAtMs: Number(row.updated_at_ms),
        deletedAtMs: row.deleted_at_ms == null ? null : Number(row.deleted_at_ms),
        agentConfig: parseAgentConfig(Coerce.nullableText(row.agent_config_json)),
        // 列值只有 NULL / 'copying' / 'failed'（写侧由 TS 类型约束），读侧断言收窄。
        copyStatus: Coerce.nullableText(row.copy_status) as Session["copyStatus"],
        copySourceSessionId: Coerce.nullableText(row.copy_source_session_id),
        copySourceSeq: row.copy_source_seq == null ? null : Number(row.copy_source_seq),
    });
}

/** TDBC-backed `chat_session` repository. */
export class SessionRepository extends BaseSqliteChatRepository<Session> implements SessionPort {
    constructor(conn: TdbcConnection) {
        super(conn, {
            findByIdSql: ChatSessionSql.findById,
            insertSql: ChatSessionSql.insert,
            deleteSql: ChatSessionSql.delete,
            entityFromRow: rowToSession,
            insertParams: (session) => [session.id, session.projectId, session.title, session.parentSessionId, session.createdAtMs, session.updatedAtMs, session.deletedAtMs, session.copyStatus, session.copySourceSessionId, session.copySourceSeq],
        });
    }

    /** agentConfigJson 省略或为 null 时这一列留空；带上时与会话行同一条事务落库。 */
    override async insert(session: Session, agentConfigJson?: string | null): Promise<void> {
        await super.insert(session);
        if (agentConfigJson != null) {
            await TdbcTemplate.execute(this.conn, this.parser, ChatSessionSql.setSessionAgentConfig, { id: session.id, agentConfigJson, updatedAtMs: session.createdAtMs });
        }
    }

    async findAliveById(id: string): Promise<Session | null> {
        const rows = await TdbcTemplate.query(this.conn, this.parser, ChatSessionSql.findAliveById, { id });
        return rows.length === 0 ? null : rowToSession(rows[0]!);
    }

    async listByProject(projectId: string): Promise<Session[]> {
        const rows = await TdbcTemplate.query(this.conn, this.parser, ChatSessionSql.listByProject, { projectId });
        return rows.map(rowToSession);
    }

    async listByParentSession(parentSessionId: string): Promise<Session[]> {
        const rows = await TdbcTemplate.query(this.conn, this.parser, ChatSessionSql.listByParentSession, { parentSessionId });
        return rows.map(rowToSession);
    }

    async listAllByProject(projectIds: readonly string[]): Promise<Session[]> {
        const rows = await TdbcTemplate.query(this.conn, this.parser, ChatSessionSql.listAllByProject, { projectIds });
        return rows.map(rowToSession);
    }

    /** nm-style: keep-public — SessionPort 端口方法；session.service 单点调用。 */
    async listAllByParentSession(parentSessionId: string): Promise<Session[]> {
        const rows = await TdbcTemplate.query(this.conn, this.parser, ChatSessionSql.listAllByParentSession, { parentSessionId });
        return rows.map(rowToSession);
    }

    async countAlive(ids: readonly string[]): Promise<number> {
        const rows = await TdbcTemplate.query<{ cnt: number }>(this.conn, this.parser, ChatSessionSql.countAlive, { ids });
        return Number(rows[0]?.cnt ?? 0);
    }

    async isDeleted(id: string): Promise<boolean> {
        const rows = await TdbcTemplate.query(this.conn, this.parser, ChatSessionSql.isDeleted, { id });
        return rows.length > 0;
    }

    async markDeleted(ids: readonly string[], deletedAtMs: number): Promise<number> {
        const result = await TdbcTemplate.execute(this.conn, this.parser, ChatSessionSql.markDeleted, { ids, deletedAtMs });
        return result.changes;
    }

    async listDeleted(): Promise<Session[]> {
        const rows = await TdbcTemplate.query(this.conn, this.parser, ChatSessionSql.listDeleted, {});
        return rows.map(rowToSession);
    }

    /** nm-style: keep-public — SessionPort 端口方法；checkpoint-backfill 任务单点调用。 */
    async listAlive(): Promise<ReadonlyArray<{ id: string; projectId: string }>> {
        const rows = await TdbcTemplate.query<{ id: string; project_id: string }>(this.conn, this.parser, ChatSessionSql.listAlive, {});
        return rows.map((row) => ({ id: String(row.id), projectId: String(row.project_id) }));
    }

    async listByCopyStatus(status: SessionCopyStatus): Promise<Session[]> {
        const rows = await TdbcTemplate.query(this.conn, this.parser, ChatSessionSql.listByCopyStatus, { status });
        return rows.map(rowToSession);
    }

    async deleteByProject(projectId: string): Promise<void> {
        await TdbcTemplate.execute(this.conn, this.parser, ChatSessionSql.deleteByProject, { projectId });
    }

    async getComposerDraftJson(id: string): Promise<string | null> {
        const rows = await TdbcTemplate.query(this.conn, this.parser, ChatSessionSql.getComposerDraftJson, { id });
        return rows.length === 0 ? null : Coerce.nullableText(rows[0]!.composer_draft_json);
    }

    async getSessionAgentConfig(id: string): Promise<string | null> {
        const rows = await TdbcTemplate.query(this.conn, this.parser, ChatSessionSql.getSessionAgentConfig, { id });
        return rows.length === 0 ? null : Coerce.nullableText(rows[0]!.agent_config_json);
    }

    /** 只写给了的字段，一个字段一条语句：title 与 agentConfigJson 连带写 updated_at_ms；copyStatus 为 null 走清复制态；只给 updatedAtMs 就只触碰活动时间。 */
    async update(id: string, changes: SessionChanges): Promise<boolean> {
        const { updatedAtMs } = changes;
        const title = changes.title === undefined ? 0 : (await TdbcTemplate.execute(this.conn, this.parser, ChatSessionSql.updateTitle, { id, title: changes.title, updatedAtMs })).changes;
        const agentConfig = changes.agentConfigJson === undefined ? 0 : (await TdbcTemplate.execute(this.conn, this.parser, ChatSessionSql.setSessionAgentConfig, { id, agentConfigJson: changes.agentConfigJson, updatedAtMs })).changes;
        const composerDraft = changes.composerDraftJson === undefined ? 0 : (await TdbcTemplate.execute(this.conn, this.parser, ChatSessionSql.setComposerDraftJson, { id, draftJson: changes.composerDraftJson })).changes;
        const copy = changes.copyStatus === undefined ? 0 : (await TdbcTemplate.execute(this.conn, this.parser, changes.copyStatus == null ? ChatSessionSql.clearCopyState : ChatSessionSql.setCopyStatus, { id, status: changes.copyStatus })).changes;
        const touched = changes.title === undefined && changes.agentConfigJson === undefined && changes.updatedAtMs !== undefined ? (await TdbcTemplate.execute(this.conn, this.parser, ChatSessionSql.touchUpdatedAt, { id, updatedAtMs })).changes : 0;
        return title + agentConfig + composerDraft + copy + touched > 0;
    }
}
