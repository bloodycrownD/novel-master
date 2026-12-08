/**
 * SQLite chat session repository.
 *
 * @module domain/repo/chat/sqlite-session.repository
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/template-helper.js";
import type { Row } from "@/internal/infra/tdbc/types.js";
import { Coerce } from "@/api/common/coerce.js";
import type { ChatSession } from "@/api/model/chat/session.js";
import type { SessionRepository } from "../port/session.port.js";
import { BaseSqliteChatRepository } from "./base-sqlite-chat.repository.js";
import { ChatSessionSql, ChatSessionSqlFragments } from "@/internal/generated/sql/chat/chat_session.mapper.generated.js";

function rowToSession(row: Row): ChatSession {
    return {
        id: String(row.id),
        projectId: String(row.project_id),
        title: Coerce.nullableText(row.title),
        parentSessionId: Coerce.nullableText(row.parent_session_id),
        createdAtMs: Number(row.created_at_ms),
        updatedAtMs: Number(row.updated_at_ms),
        deletedAtMs: row.deleted_at_ms == null ? null : Number(row.deleted_at_ms),
        // 列值只有 NULL / 'copying' / 'failed'（写侧由 TS 类型约束），读侧断言收窄。
        copyStatus: Coerce.nullableText(row.copy_status) as ChatSession["copyStatus"],
        copySourceSessionId: Coerce.nullableText(row.copy_source_session_id),
        copySourceSeq: row.copy_source_seq == null ? null : Number(row.copy_source_seq),
    };
}

/** TDBC-backed `chat_session` repository. */
export class SqliteSessionRepository extends BaseSqliteChatRepository<ChatSession> implements SessionRepository {
    constructor(conn: TdbcConnection) {
        super(conn, {
            table: "chat_session",
            columns: ChatSessionSqlFragments.selectColumns,
            insertSql: ChatSessionSql.insert,
            entityFromRow: rowToSession,
            insertParams: (session) => [session.id, session.projectId, session.title, session.parentSessionId, session.createdAtMs, session.updatedAtMs, session.deletedAtMs, session.copyStatus, session.copySourceSessionId, session.copySourceSeq],
        });
    }

    async listByProject(projectId: string): Promise<ChatSession[]> {
        const rows = await TdbcTemplate.query(this.conn, this.parser, ChatSessionSql.listByProject, { projectId });
        return rows.map(rowToSession);
    }

    async listByParentSession(parentSessionId: string): Promise<ChatSession[]> {
        const rows = await TdbcTemplate.query(this.conn, this.parser, ChatSessionSql.listByParentSession, { parentSessionId });
        return rows.map(rowToSession);
    }

    async listAllByProject(projectId: string): Promise<ChatSession[]> {
        const rows = await TdbcTemplate.query(this.conn, this.parser, ChatSessionSql.listAllByProject, { projectId });
        return rows.map(rowToSession);
    }

    /** nm-style: keep-public — SessionRepository 端口方法；session.service 单点调用。 */
    async listAllByParentSession(parentSessionId: string): Promise<ChatSession[]> {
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

    async listDeleted(): Promise<ChatSession[]> {
        const rows = await TdbcTemplate.query(this.conn, this.parser, ChatSessionSql.listDeleted, {});
        return rows.map(rowToSession);
    }

    /** nm-style: keep-public — SessionRepository 端口方法；checkpoint-backfill 任务单点调用。 */
    async listAlive(): Promise<ReadonlyArray<{ id: string; projectId: string }>> {
        const rows = await TdbcTemplate.query<{ id: string; project_id: string }>(this.conn, this.parser, ChatSessionSql.listAlive, {});
        return rows.map((row) => ({ id: String(row.id), projectId: String(row.project_id) }));
    }

    /** nm-style: keep-public — SessionRepository 端口方法；session.service 单点调用。 */
    async listByCopyStatus(status: ChatSession["copyStatus"]): Promise<ChatSession[]> {
        const rows = await TdbcTemplate.query(this.conn, this.parser, ChatSessionSql.listByCopyStatus, { status });
        return rows.map(rowToSession);
    }

    /** nm-style: keep-public — SessionRepository 端口方法；session.service 单点调用。 */
    async setCopyStatus(id: string, status: NonNullable<ChatSession["copyStatus"]>): Promise<boolean> {
        const result = await TdbcTemplate.execute(this.conn, this.parser, ChatSessionSql.setCopyStatus, { id, status });
        return result.changes > 0;
    }

    /** nm-style: keep-public — SessionRepository 端口方法；session.service 单点调用。 */
    async clearCopyState(id: string): Promise<boolean> {
        const result = await TdbcTemplate.execute(this.conn, this.parser, ChatSessionSql.clearCopyState, { id });
        return result.changes > 0;
    }

    /** nm-style: keep-public — SessionRepository 端口方法；session.service 单点调用。 */
    async updateTitle(id: string, title: string, updatedAtMs: number): Promise<boolean> {
        const result = await TdbcTemplate.execute(this.conn, this.parser, ChatSessionSql.updateTitle, { id, title, updatedAtMs });
        return result.changes > 0;
    }

    async deleteByProject(projectId: string): Promise<void> {
        await TdbcTemplate.execute(this.conn, this.parser, ChatSessionSql.deleteByProject, { projectId });
    }

    async getComposerDraftJson(id: string): Promise<string | null> {
        const rows = await TdbcTemplate.query(this.conn, this.parser, ChatSessionSql.getComposerDraftJson, { id });
        if (rows.length === 0) {
            return null;
        }
        return Coerce.nullableText(rows[0]!.composer_draft_json);
    }

    async setComposerDraftJson(id: string, draftJson: string | null): Promise<boolean> {
        const result = await TdbcTemplate.execute(this.conn, this.parser, ChatSessionSql.setComposerDraftJson, { id, draftJson });
        return result.changes > 0;
    }

    async getSessionAgentConfig(id: string): Promise<string | null> {
        const rows = await TdbcTemplate.query(this.conn, this.parser, ChatSessionSql.getSessionAgentConfig, { id });
        if (rows.length === 0) {
            return null;
        }
        return Coerce.nullableText(rows[0]!.agent_config_json);
    }

    async setSessionAgentConfig(id: string, agentConfigJson: string | null, updatedAtMs: number): Promise<boolean> {
        // 绑定切换是会话活动（区别于高频草稿写），同步更新 updated_at_ms。
        const result = await TdbcTemplate.execute(this.conn, this.parser, ChatSessionSql.setSessionAgentConfig, { id, agentConfigJson, updatedAtMs });
        return result.changes > 0;
    }

    async touchUpdatedAt(id: string, updatedAtMs: number): Promise<boolean> {
        const result = await TdbcTemplate.execute(this.conn, this.parser, ChatSessionSql.touchUpdatedAt, { id, updatedAtMs });
        return result.changes > 0;
    }
}
