/**
 * 项目仓储实现。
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
import type { ProjectChanges, ProjectFilter, ProjectPort, ProjectQuery, ProjectUpdateFilter } from "../port/project.port.js";
import { ChatProjectSql } from "@/internal/generated/sql/chat/chat_project.mapper.generated.js";

function rowToProject(row: Row): Project {
    const agentConfigJson = Coerce.nullableText(row.agent_config_json);
    const deletedAtMs = row.deleted_at_ms == null ? null : Number(row.deleted_at_ms);
    return new Project(String(row.id), String(row.name), Number(row.created_at_ms), Number(row.updated_at_ms), agentConfigJson, deletedAtMs);
}

function queryParams(query: ProjectQuery): Record<string, unknown> {
    return { id: query.id, ids: query.ids, deleted: query.deleted };
}

function hasChanges(changes: ProjectChanges): boolean {
    return changes.name !== undefined || changes.agentConfigJson !== undefined || changes.deletedAtMs !== undefined || changes.updatedAtMs !== undefined;
}

function updateParams(id: string | undefined, ids: readonly string[] | undefined, changes: ProjectChanges, filter?: ProjectUpdateFilter): Record<string, unknown> {
    return { id, ids, name: changes.name, agentConfigJson: changes.agentConfigJson, updatedAtMs: changes.updatedAtMs, deletedAtMs: changes.deletedAtMs, deleted: filter?.deleted };
}

/** TDBC-backed `chat_project` repository. */
export class SqliteProjectRepository extends BaseRepository implements ProjectPort {
    constructor(tdbcTemplate: TdbcTemplate) {
        super(tdbcTemplate);
    }

    async queryByParams(query: ProjectQuery): Promise<Result<Project[], AppError>> {
        if (query.ids?.length !== 0) {
            const rows = await this.tdbcTemplate.query(ChatProjectSql.queryByParams, queryParams(query));
            return Result.ok(rows.map(rowToProject));
        }
        return Result.ok([]);
    }

    async queryById(id: string, filter?: ProjectFilter): Promise<Result<Project | null, AppError>> {
        const rows = await this.tdbcTemplate.query(ChatProjectSql.queryByParams, queryParams({ ...filter, id }));
        return Result.ok(rows.length === 0 ? null : rowToProject(rows[0]!));
    }

    async count(query: ProjectQuery): Promise<Result<number, AppError>> {
        if (query.ids?.length !== 0) {
            const rows = await this.tdbcTemplate.query<{ cnt: number }>(ChatProjectSql.count, queryParams(query));
            return Result.ok(Number(rows[0]?.cnt ?? 0));
        }
        return Result.ok(0);
    }

    async insert(project: Project, agentConfigJson?: string | null): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(ChatProjectSql.insert, {
            id: project.id,
            name: project.name,
            createdAtMs: project.createdAtMs,
            updatedAtMs: project.updatedAtMs,
            deletedAtMs: project.deletedAtMs,
            agentConfigJson: agentConfigJson ?? null,
        });
        return Result.ok(undefined);
    }

    async updateById(id: string, changes: ProjectChanges, filter?: ProjectUpdateFilter): Promise<Result<boolean, AppError>> {
        if (hasChanges(changes)) {
            const result = await this.tdbcTemplate.execute(ChatProjectSql.updateById, updateParams(id, undefined, changes, filter));
            return Result.ok(result.changes > 0);
        }
        return Result.ok(false);
    }

    async updateByIds(ids: readonly string[], changes: ProjectChanges, filter?: ProjectUpdateFilter): Promise<Result<number, AppError>> {
        if (ids.length !== 0 && hasChanges(changes)) {
            const result = await this.tdbcTemplate.execute(ChatProjectSql.updateById, updateParams(undefined, ids, changes, filter));
            return Result.ok(result.changes);
        }
        return Result.ok(0);
    }

    async deleteById(id: string): Promise<Result<boolean, AppError>> {
        const result = await this.tdbcTemplate.execute(ChatProjectSql.deleteById, { id });
        return Result.ok(result.changes > 0);
    }
}
