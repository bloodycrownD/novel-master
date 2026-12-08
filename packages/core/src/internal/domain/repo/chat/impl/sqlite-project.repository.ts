/**
 * SQLite chat project repository.
 *
 * @module domain/repo/chat/sqlite-project.repository
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/template-helper.js";
import type { Row } from "@/internal/infra/tdbc/types.js";
import { Coerce } from "@/api/common/coerce.js";
import type { ChatProject } from "@/api/model/chat/project.js";
import type { ProjectRepository } from "../port/project.port.js";
import { BaseSqliteChatRepository } from "./base-sqlite-chat.repository.js";
import { ChatProjectSql, ChatProjectSqlFragments } from "@/internal/generated/sql/chat/chat_project.mapper.generated.js";

function rowToProject(row: Row): ChatProject {
    return {
        id: String(row.id),
        name: String(row.name),
        createdAtMs: Number(row.created_at_ms),
        updatedAtMs: Number(row.updated_at_ms),
    };
}

/** TDBC-backed `chat_project` repository. */
export class SqliteProjectRepository extends BaseSqliteChatRepository<ChatProject> implements ProjectRepository {
    constructor(conn: TdbcConnection) {
        super(conn, {
            table: "chat_project",
            columns: ChatProjectSqlFragments.selectColumns,
            insertSql: ChatProjectSql.insert,
            entityFromRow: rowToProject,
            insertParams: (project) => [project.id, project.name, project.createdAtMs, project.updatedAtMs],
        });
    }

    async list(): Promise<ChatProject[]> {
        const rows = await TdbcTemplate.query(this.conn, this.parser, ChatProjectSql.list, {});
        return rows.map(rowToProject);
    }

    /** nm-style: keep-public — ProjectRepository 端口方法；project.service 单点调用。 */
    async updateName(id: string, name: string, updatedAtMs: number): Promise<boolean> {
        const result = await TdbcTemplate.execute(this.conn, this.parser, ChatProjectSql.updateName, { id, name, updatedAtMs });
        return result.changes > 0;
    }

    /** nm-style: keep-public — ProjectRepository 端口方法（project.port.ts:20）；project.service 复制链单点经端口调用。 */
    async getAgentConfig(id: string): Promise<string | null> {
        const rows = await TdbcTemplate.query(this.conn, this.parser, ChatProjectSql.getAgentConfig, { id });
        if (rows.length === 0) {
            return null;
        }
        return Coerce.nullableText(rows[0]!.agent_config_json);
    }

    /** nm-style: keep-public — ProjectRepository 端口方法（project.port.ts:23）；project-lifecycle.manager 单点经端口调用。 */
    async updateAgentConfig(id: string, configJson: string | null, updatedAtMs: number): Promise<boolean> {
        const result = await TdbcTemplate.execute(this.conn, this.parser, ChatProjectSql.updateAgentConfig, { id, configJson, updatedAtMs });
        return result.changes > 0;
    }

    // nm-style: keep-public — ProjectRepository 端口方法；project.service 单点调用。
    async countAlive(ids: readonly string[]): Promise<number> {
        const rows = await TdbcTemplate.query<{ cnt: number }>(this.conn, this.parser, ChatProjectSql.countAlive, { ids });
        return Number(rows[0]?.cnt ?? 0);
    }

    async isDeleted(id: string): Promise<boolean> {
        const rows = await TdbcTemplate.query(this.conn, this.parser, ChatProjectSql.isDeleted, { id });
        return rows.length > 0;
    }

    // nm-style: keep-public — ProjectRepository 端口方法；project.service 单点调用。
    async markDeleted(ids: readonly string[], deletedAtMs: number): Promise<number> {
        const result = await TdbcTemplate.execute(this.conn, this.parser, ChatProjectSql.markDeleted, { ids, deletedAtMs });
        return result.changes;
    }

    // nm-style: keep-public — ProjectRepository 端口方法；project.service 单点调用。
    async listDeleted(): Promise<ChatProject[]> {
        const rows = await TdbcTemplate.query(this.conn, this.parser, ChatProjectSql.listDeleted, {});
        return rows.map(rowToProject);
    }
}
