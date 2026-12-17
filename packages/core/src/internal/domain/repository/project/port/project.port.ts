/**
 * Chat project repository port.
 *
 * @module domain/repo/chat/project.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { Project } from "@/api/model/project/project.js";

/** 项目行的选择性更新：给了哪个字段就写哪个；updatedAtMs 必给。 */
export interface ProjectChanges {
    readonly name?: string;
    /** 为 null 时清空列。 */
    readonly agentConfigJson?: string | null;
    readonly updatedAtMs: number;
}

/** Persistence for `chat_project` rows. */
export interface ProjectPort {
    list(): Promise<Result<Project[], AppError>>;

    findById(id: string): Promise<Result<Project | null, AppError>>;

    /** agentConfigJson 省略或为 null 时该列留空。 */
    insert(project: Project, agentConfigJson?: string | null): Promise<Result<void, AppError>>;

    /** 按 id 更新给了的字段（选择性更新），同时把 updated_at_ms 写成 updatedAtMs；返回是否写到行。 */
    update(id: string, changes: ProjectChanges): Promise<Result<boolean, AppError>>;

    /** 读取 `agent_config_json` 列原始 JSON；未设置时为 null。 */
    getAgentConfig(id: string): Promise<Result<string | null, AppError>>;


    delete(id: string): Promise<Result<boolean, AppError>>;

    /** 这些 id 里仍在用（未标记删除）的行数。 */
    countAlive(ids: readonly string[]): Promise<Result<number, AppError>>;

    /** 该项目是否已标记删除；项目不存在时为 false。 */
    isDeleted(id: string): Promise<Result<boolean, AppError>>;

    /** 标记删除：置 `deleted_at_ms`，已在用的行不动；返回标记到的行数。 */
    markDeleted(ids: readonly string[], deletedAtMs: number): Promise<Result<number, AppError>>;

    /** 全部已标记删除、待清理的项目。 */
    listDeleted(): Promise<Result<Project[], AppError>>;
}
