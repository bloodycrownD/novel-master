/**
 * Project application service port.
 *
 * @module service/chat/project.port
 */

import type { AppError } from "@/errors/app-error.js";
import type { Result } from "@/errors/either.js";
import type { ValidateAgentDefinitionOptions } from "@/domain/agent/logic/validate-agent-definition.js";
import type { ChatProject } from "@/domain/chat/model/project.js";
import type {
    ProjectAgentConfig,
    ProjectAgentConfigPatch,
} from "@/domain/chat/model/project-agent-config.js";

/** Project CRUD and copy operations. */
export interface ProjectService {
    list(): Promise<ChatProject[]>;

    get(id: string): Promise<Result<ChatProject, AppError>>;

    create(name: string): Promise<Result<ChatProject, AppError>>;

    rename(id: string, name: string): Promise<Result<ChatProject, AppError>>;

    /**
     * 标记删除（不清理数据）：任一 id 不存在或已标记 → `CHAT_NOT_FOUND`；
     * 这些项目下有会话正在生成 → `PROJECT_BUSY`。两者都不改任何数据。
     */
    delete(ids: readonly string[]): Promise<Result<void, AppError>>;

    /** 清理全部已标记删除的项目，返回清掉的个数；清了几个都会跑一次 blob 与文件缓存 GC。 */
    purgeDeleted(): Promise<Result<number, AppError>>;

    /** Copies project metadata and project-domain template VFS only. */
    copy(id: string): Promise<Result<ChatProject, AppError>>;

    /** 读取项目智能体配置；列 NULL 时返回 `{ mode: "follow" }`。 */
    getAgentConfig(id: string): Promise<Result<ProjectAgentConfig, AppError>>;

    /** 合并 patch、校验并持久化项目智能体配置。 */
    updateAgentConfig(
        id: string,
        patch: ProjectAgentConfigPatch,
        options?: ValidateAgentDefinitionOptions
    ): Promise<Result<ProjectAgentConfig, AppError>>;
}
