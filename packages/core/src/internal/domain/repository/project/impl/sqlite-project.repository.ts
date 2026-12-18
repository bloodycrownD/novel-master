/**
 * SQLite chat project repository.
 *
 * @module domain/repo/project/sqlite-project.repository
 */

import type { Row } from "@/api/driver/tdbc.js";
import type { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { Coerce } from "@/api/common/util/coerce.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Project } from "@/api/model/project/project.js";
import { BaseRepository } from "../../common/base.repository.js";
import type { ProjectChanges, ProjectPort } from "../port/project.port.js";
import { ChatProjectSql } from "@/internal/generated/sql/chat/chat_project.mapper.generated.js";

function rowToProject(row: Row): Project {
    return new Project(String(row.id), String(row.name), Number(row.created_at_ms), Number(row.updated_at_ms));
}

/** TDBC-backed `chat_project` repository. */
export class SqliteProjectRepository extends BaseRepository implements ProjectPort {
    constructor(tdbcTemplate: TdbcTemplate) {
        super(tdbcTemplate);
    }

    async findById(id: string): Promise<Result<Project | null, AppError>> {
        const rows = await this.tdbcTemplate.query(ChatProjectSql.findById, { id });
        return Result.ok(rows.length === 0 ? null : rowToProject(rows[0]!));
    }

    /** 智能体配置没给时这一列留空；给了就走带上该列的那条 INSERT。 */
    async insert(project: Project, agentConfigJson?: string | null): Promise<Result<void, AppError>> {
        if (agentConfigJson != null) {
            await this.tdbcTemplate.execute(ChatProjectSql.insertWithAgentConfig, { id: project.id, name: project.name, createdAtMs: project.createdAtMs, updatedAtMs: project.updatedAtMs, agentConfigJson });
            return Result.ok(undefined);
        }
        await this.tdbcTemplate.execute(ChatProjectSql.insert, { id: project.id, name: project.name, createdAtMs: project.createdAtMs, updatedAtMs: project.updatedAtMs });
        return Result.ok(undefined);
    }

    async delete(id: string): Promise<Result<boolean, AppError>> {
        const result = await this.tdbcTemplate.execute(ChatProjectSql.delete, { id });
        return Result.ok(result.changes > 0);
    }
    /** 只写给了的字段：name 与 agentConfigJson 各对应一条语句，都带上 updatedAtMs；两个都没给就只触碰 updated_at_ms。返回是否写到行。 */
    async update(id: string, changes: ProjectChanges): Promise<Result<boolean, AppError>> {
        const { updatedAtMs } = changes;
        const name = changes.name === undefined ? 0 : (await this.tdbcTemplate.execute(ChatProjectSql.updateName, { id, name: changes.name, updatedAtMs })).changes;
        const agentConfig = changes.agentConfigJson === undefined ? 0 : (await this.tdbcTemplate.execute(ChatProjectSql.updateAgentConfig, { id, configJson: changes.agentConfigJson, updatedAtMs })).changes;
        const touched = changes.name === undefined && changes.agentConfigJson === undefined ? (await this.tdbcTemplate.execute(ChatProjectSql.touchUpdatedAt, { id, updatedAtMs })).changes : 0;
        return Result.ok(name + agentConfig + touched > 0);
    }

    async list(): Promise<Result<Project[], AppError>> {
        const rows = await this.tdbcTemplate.query(ChatProjectSql.list, {});
        return Result.ok(rows.map(rowToProject));
    }

    /** nm-style: keep-public — ProjectPort 端口方法（project.port.ts:20）；project.service 复制链单点经端口调用。 */
    async getAgentConfig(id: string): Promise<Result<string | null, AppError>> {
        const rows = await this.tdbcTemplate.query(ChatProjectSql.getAgentConfig, { id });
        return Result.ok(rows.length === 0 ? null : Coerce.nullableText(rows[0]!.agent_config_json));
    }

    // nm-style: keep-public — ProjectPort 端口方法；project.service 单点调用。
    async countAlive(ids: readonly string[]): Promise<Result<number, AppError>> {
        const rows = await this.tdbcTemplate.query<{ cnt: number }>(ChatProjectSql.countAlive, { ids });
        return Result.ok(Number(rows[0]?.cnt ?? 0));
    }

    async isDeleted(id: string): Promise<Result<boolean, AppError>> {
        const rows = await this.tdbcTemplate.query(ChatProjectSql.isDeleted, { id });
        return Result.ok(rows.length > 0);
    }

    // nm-style: keep-public — ProjectPort 端口方法；project.service 单点调用。
    async markDeleted(ids: readonly string[], deletedAtMs: number): Promise<Result<number, AppError>> {
        const result = await this.tdbcTemplate.execute(ChatProjectSql.markDeleted, { ids, deletedAtMs });
        return Result.ok(result.changes);
    }

    // nm-style: keep-public — ProjectPort 端口方法；project.service 单点调用。
    async listDeleted(): Promise<Result<Project[], AppError>> {
        const rows = await this.tdbcTemplate.query(ChatProjectSql.listDeleted, {});
        return Result.ok(rows.map(rowToProject));
    }
}
