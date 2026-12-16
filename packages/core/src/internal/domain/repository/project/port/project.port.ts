/**
 * Chat project repository port.
 *
 * @module domain/repo/chat/project.port
 */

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
    list(): Promise<Project[]>;

    findById(id: string): Promise<Project | null>;

    /** agentConfigJson 省略或为 null 时该列留空。 */
    insert(project: Project, agentConfigJson?: string | null): Promise<void>;

    /** 按 id 更新给了的字段（选择性更新），同时把 updated_at_ms 写成 updatedAtMs；返回是否写到行。 */
    update(id: string, changes: ProjectChanges): Promise<boolean>;

    /** 读取 `agent_config_json` 列原始 JSON；未设置时为 null。 */
    getAgentConfig(id: string): Promise<string | null>;


    delete(id: string): Promise<boolean>;

    /** 这些 id 里仍在用（未标记删除）的行数。 */
    countAlive(ids: readonly string[]): Promise<number>;

    /** 该项目是否已标记删除；项目不存在时为 false。 */
    isDeleted(id: string): Promise<boolean>;

    /** 标记删除：置 `deleted_at_ms`，已在用的行不动；返回标记到的行数。 */
    markDeleted(ids: readonly string[], deletedAtMs: number): Promise<number>;

    /** 全部已标记删除、待清理的项目。 */
    listDeleted(): Promise<Project[]>;
}
