/**
 * 项目仓储端口。
 *
 * @module domain/repo/project/project.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { Project } from "@/api/model/project/project.js";

/** 项目行查询条件：字段都可省略，传了才作为 WHERE 条件。 */
export interface ProjectQuery {
    readonly id?: string;
    readonly ids?: readonly string[];
    /** true 只看已标记删除的行；false 只看未标记删除的行；省略全部。 */
    readonly deleted?: boolean;
}

/** 按 id 查询时附带的过滤条件（id 由 queryById 的第一个参数给出）。 */
export type ProjectFilter = Omit<ProjectQuery, "id" | "ids">;

/** 项目行的选择性更新：给了哪个字段就写哪个。 */
export interface ProjectChanges {
    readonly name?: string;
    /** 为 null 时清空列。 */
    readonly agentConfigJson?: string | null;
    readonly deletedAtMs?: number;
    readonly updatedAtMs?: number;
}

/** 更新的条件参数：deleted 与查询同义，false 只改未删除行，true 只改已删除行。 */
export type ProjectUpdateFilter = Pick<ProjectQuery, "deleted">;

/** `chat_project` 表的读写。 */
export interface ProjectPort {
    /** 按条件列项目行，按 created_at_ms 升序；条件都可省略。 */
    queryByParams(query: ProjectQuery): Promise<Result<Project[], AppError>>;

    /** 按 id 取一行；不存在或条件不匹配返回 null。 */
    queryById(id: string, filter?: ProjectFilter): Promise<Result<Project | null, AppError>>;

    /** 按 id 批量取行；不存在的 id 不在结果中。 */

    /** 按条件计数。 */
    count(query: ProjectQuery): Promise<Result<number, AppError>>;

    /** 插入一行；agentConfigJson 给了就写进 agent_config_json 列。 */
    insert(project: Project, agentConfigJson?: string | null): Promise<Result<void, AppError>>;

    /** 按 id 选择性更新：给了哪个字段就写哪个；返回是否改到行。 */
    updateById(id: string, changes: ProjectChanges, filter?: ProjectUpdateFilter): Promise<Result<boolean, AppError>>;

    /** 按 id 批量选择性更新：给了哪个字段就写哪个；返回改到的行数。 */
    updateByIds(ids: readonly string[], changes: ProjectChanges, filter?: ProjectUpdateFilter): Promise<Result<number, AppError>>;

    /** 按 id 删除一行；返回是否删到行。 */
    deleteById(id: string): Promise<Result<boolean, AppError>>;
}
