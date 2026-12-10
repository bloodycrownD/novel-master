/**
 * Default project service（门面）：create / copy / delete 的事务编排已收进
 * `internal/domain/manager/chat/project-lifecycle.manager`（§5.3），本服务
 * 逐方法一行转调。
 *
 * @module service/chat/impl/project.service
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import type { ChatProject } from "@/api/model/chat/project.js";
import type { ProjectRepository } from "@/internal/domain/repo/chat/port/project.port.js";
import type { SessionRepository } from "@/internal/domain/repo/chat/port/session.port.js";
import type { MessageRepository } from "@/internal/domain/repo/chat/port/message.port.js";
import type { VfsEntryRepository } from "@/internal/domain/repo/vfs/port/vfs-entry.port.js";
import { ProjectLifecycle } from "@/internal/domain/manager/chat/project-lifecycle.manager.js";
import { ChatEntity } from "@/internal/domain/component/chat/rename-chat-entity.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import type { ProjectService } from "../port/project.port.js";

/** Dependencies for {@link DefaultProjectService}. */
interface ProjectServiceDeps {
    readonly conn: TdbcConnection;
    readonly projects: ProjectRepository;
    readonly sessions: SessionRepository;
    readonly messages: MessageRepository;
    readonly vfs: VfsEntryRepository;
}

/**
 * Project service with VFS template copy on `copy`（门面）。
 */
export class DefaultProjectService implements ProjectService {
    constructor(private readonly deps: ProjectServiceDeps) {}

    list(): Promise<ChatProject[]> {
        return this.deps.projects.list();
    }

    async get(id: string): Promise<Result<ChatProject, AppError>> {
        const project = await this.deps.projects.findById(id);
        if (project == null || await this.deps.projects.isDeleted(id)) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `project not found: ${id}`, kind: "project", id }));
        }
        return Result.ok(project);
    }

    async create(name: string): Promise<Result<ChatProject, AppError>> {
        return ProjectLifecycle.create({ conn: this.deps.conn }, name);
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
            update: (sessionId, trimmed, updatedAtMs) => this.deps.projects.updateName(sessionId, trimmed, updatedAtMs),
        });
    }

    async delete(ids: readonly string[]): Promise<Result<void, AppError>> {
        return ProjectLifecycle.remove({ conn: this.deps.conn }, ids);
    }

    async copy(id: string): Promise<Result<ChatProject, AppError>> {
        return ProjectLifecycle.copy({ conn: this.deps.conn, projects: this.deps.projects }, id);
    }
}
