/**
 * Chat 项目能力契约：项目 CRUD 与复制（chat 域的对外端口）。
 *
 * 原 port.ts 拆分落位（core-api-internal 接口布局统一）。
 *
 * 实现由 `api/service/chat/impl` 提供；工具与编排侧依赖本端口，不依赖 service。
 *
 * @module api/service/project/port/project.port
 */
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { Project } from "@/api/model/project/project.js";

/**
 * Project application service port.
 */

/** Project CRUD and copy operations. */
export interface ProjectService {
    list(): Promise<Result<Project[], AppError>>;

    getById(id: string): Promise<Result<Project, AppError>>;

    create(name: string): Promise<Result<Project, AppError>>;

    rename(id: string, name: string): Promise<Result<Project, AppError>>;

    /**
     * 标记删除（不清理数据）：任一 id 不存在或已标记 → `CHAT_NOT_FOUND`；
     * 这些项目下有会话正在生成 → `PROJECT_BUSY`。两者都不改任何数据。
     * 提交成功后服务发布 EVENT_PROJECT_DELETE，数据留待手动清理。
     */
    deleteByIds(ids: readonly string[]): Promise<Result<void, AppError>>;

    /** Copies project metadata and project-domain template VFS only. */
    copy(id: string): Promise<Result<Project, AppError>>;
}
