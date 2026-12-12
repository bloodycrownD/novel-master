/**
 * Default project service（门面）：create / copy / delete 的事务编排已收进
 * `internal/domain/manager/chat/project-manager.manager`（§5.3），本服务
 * 逐方法一行转调。依赖不再走构造参数：连接与事务编排经登记表取值属性现取
 * （内部行 projectManager），仓储按连接现造（事务回调内用回调连接现造的
 * 红线同款口径）。
 *
 * @module service/chat/impl/project.service
 */

import type { ChatProject } from "@/api/model/chat/project.js";
import { SqliteProjectRepository } from "@/internal/domain/repo/chat/impl/sqlite-project.repository.js";
import { ChatEntity } from "@/internal/domain/component/chat/rename-chat-entity.js";
import { CoreInternal } from "@/api/registry/core-internal.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import type { ProjectService } from "../port/project.port.js";

/**
 * Project service with VFS template copy on `copy`（门面）。
 */
export class DefaultProjectService implements ProjectService {
    private get conn() { return CoreInternal.get("conn"); }

    private get projectManager() { return CoreInternal.get("projectManager"); }

    list(): Promise<ChatProject[]> {
        return new SqliteProjectRepository(this.conn).list();
    }

    async get(id: string): Promise<Result<ChatProject, AppError>> {
        const projects = new SqliteProjectRepository(this.conn);
        const project = await projects.findById(id);
        if (project == null || await projects.isDeleted(id)) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `project not found: ${id}`, kind: "project", id }));
        }
        return Result.ok(project);
    }

    async create(name: string): Promise<Result<ChatProject, AppError>> {
        return this.projectManager.create(name);
    }

    async rename(id: string, name: string): Promise<Result<ChatProject, AppError>> {
        return ChatEntity.rename({
            id,
            rawName: name,
            field: "name",
            emptyDetail: "project name must not be empty",
            kind: "project",
            notFoundDetail: `project not found: ${id}`,
            getExisting: () => this.get(id),
            update: (sessionId, trimmed, updatedAtMs) => new SqliteProjectRepository(this.conn).updateName(sessionId, trimmed, updatedAtMs),
        });
    }

    async delete(ids: readonly string[]): Promise<Result<void, AppError>> {
        return this.projectManager.remove(ids);
    }

    async copy(id: string): Promise<Result<ChatProject, AppError>> {
        return this.projectManager.copy(id);
    }
}
