/**
 * Chat project repository port.
 *
 * @module domain/repo/chat/project.port
 */

import type { ChatProject } from "@/api/model/chat/project.js";

/** Persistence for `chat_project` rows. */
export interface ProjectRepository {
    list(): Promise<ChatProject[]>;

    findById(id: string): Promise<ChatProject | null>;

    insert(project: ChatProject): Promise<void>;

    updateName(id: string, name: string, updatedAtMs: number): Promise<boolean>;

    /** 读取 `agent_config_json` 列原始 JSON；未设置时为 null。 */
    getAgentConfig(id: string): Promise<string | null>;

    /** 写入 `agent_config_json` 列并更新 `updated_at_ms`；`configJson` 为 null 时清空列。 */
    updateAgentConfig(id: string, configJson: string | null, updatedAtMs: number): Promise<boolean>;

    delete(id: string): Promise<boolean>;

    /** 这些 id 里仍在用（未标记删除）的行数。 */
    countAlive(ids: readonly string[]): Promise<number>;

    /** 该项目是否已标记删除；项目不存在时为 false。 */
    isDeleted(id: string): Promise<boolean>;

    /** 标记删除：置 `deleted_at_ms`，已在用的行不动；返回标记到的行数。 */
    markDeleted(ids: readonly string[], deletedAtMs: number): Promise<number>;

    /** 全部已标记删除、待清理的项目。 */
    listDeleted(): Promise<ChatProject[]>;
}
