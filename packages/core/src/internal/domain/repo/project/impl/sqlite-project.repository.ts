/**
 * SQLite chat project repository.
 *
 * @module domain/repo/project/sqlite-project.repository
 */

import type { TdbcConnection, Row } from "@/api/driver/tdbc.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/template-helper.js";
import { Coerce } from "@/api/common/coerce.js";
import { Project } from "@/api/model/project/project.js";
import type { ProjectChanges, ProjectPort } from "../port/project.port.js";
import { BaseSqliteChatRepository } from "../../chat/impl/base-sqlite-chat.repository.js";
import { ChatProjectSql } from "@/internal/generated/sql/chat/chat_project.mapper.generated.js";

function rowToProject(row: Row): Project {
    return new Project(String(row.id), String(row.name), Number(row.created_at_ms), Number(row.updated_at_ms));
}

/** TDBC-backed `chat_project` repository. */
export class SqliteProjectRepository extends BaseSqliteChatRepository<Project> implements ProjectPort {
    constructor(conn: TdbcConnection) {
        super(conn, {
            findByIdSql: ChatProjectSql.findById,
            insertSql: ChatProjectSql.insert,
            deleteSql: ChatProjectSql.delete,
            entityFromRow: rowToProject,
            insertParams: (project) => [project.id, project.name, project.createdAtMs, project.updatedAtMs],
        });
    }

    /** agentConfigJson 省略或为 null 时该列留空；带上时与项目行同一条 INSERT 落库。 */
    override async insert(project: Project, agentConfigJson?: string | null): Promise<void> {
        if (agentConfigJson == null) {
            await super.insert(project);
            return;
        }
        await TdbcTemplate.execute(this.conn, this.parser, ChatProjectSql.insertWithAgentConfig, { id: project.id, name: project.name, createdAtMs: project.createdAtMs, updatedAtMs: project.updatedAtMs, agentConfigJson });
    }

    /** 只写给了的字段：name 与 agentConfigJson 各对应一条语句，都带上 updatedAtMs；两个都没给就只触碰 updated_at_ms。返回是否写到行。 */
    async update(id: string, changes: ProjectChanges): Promise<boolean> {
        const { updatedAtMs } = changes;
        const name = changes.name === undefined ? 0 : (await TdbcTemplate.execute(this.conn, this.parser, ChatProjectSql.updateName, { id, name: changes.name, updatedAtMs })).changes;
        const agentConfig = changes.agentConfigJson === undefined ? 0 : (await TdbcTemplate.execute(this.conn, this.parser, ChatProjectSql.updateAgentConfig, { id, configJson: changes.agentConfigJson, updatedAtMs })).changes;
        const touched = changes.name === undefined && changes.agentConfigJson === undefined ? (await TdbcTemplate.execute(this.conn, this.parser, ChatProjectSql.touchUpdatedAt, { id, updatedAtMs })).changes : 0;
        return name + agentConfig + touched > 0;
    }

    async list(): Promise<Project[]> {
        const rows = await TdbcTemplate.query(this.conn, this.parser, ChatProjectSql.list, {});
        return rows.map(rowToProject);
    }

        /** nm-style: keep-public — ProjectPort 端口方法（project.port.ts:20）；project.service 复制链单点经端口调用。 */
    async getAgentConfig(id: string): Promise<string | null> {
        const rows = await TdbcTemplate.query(this.conn, this.parser, ChatProjectSql.getAgentConfig, { id });
        if (rows.length === 0) {
            return null;
        }
        return Coerce.nullableText(rows[0]!.agent_config_json);
    }

        // nm-style: keep-public — ProjectPort 端口方法；project.service 单点调用。
    async countAlive(ids: readonly string[]): Promise<number> {
        const rows = await TdbcTemplate.query<{ cnt: number }>(this.conn, this.parser, ChatProjectSql.countAlive, { ids });
        return Number(rows[0]?.cnt ?? 0);
    }

    async isDeleted(id: string): Promise<boolean> {
        const rows = await TdbcTemplate.query(this.conn, this.parser, ChatProjectSql.isDeleted, { id });
        return rows.length > 0;
    }

    // nm-style: keep-public — ProjectPort 端口方法；project.service 单点调用。
    async markDeleted(ids: readonly string[], deletedAtMs: number): Promise<number> {
        const result = await TdbcTemplate.execute(this.conn, this.parser, ChatProjectSql.markDeleted, { ids, deletedAtMs });
        return result.changes;
    }

    // nm-style: keep-public — ProjectPort 端口方法；project.service 单点调用。
    async listDeleted(): Promise<Project[]> {
        const rows = await TdbcTemplate.query(this.conn, this.parser, ChatProjectSql.listDeleted, {});
        return rows.map(rowToProject);
    }
}
