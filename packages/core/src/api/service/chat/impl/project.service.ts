/**
 * Default project service.
 *
 * @module service/chat/impl/project.service
 */

import { Random } from "@/api/common/random.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import type { ChatProject } from "@/api/model/chat/project.js";
import type { ProjectRepository } from "@/internal/domain/repo/chat/port/project.port.js";
import type { SessionRepository } from "@/internal/domain/repo/chat/port/session.port.js";
import type { MessageRepository } from "@/internal/domain/repo/chat/port/message.port.js";
import type { VfsEntryRepository } from "@/internal/domain/repo/vfs/port/vfs-entry.port.js";
import { ProjectLifecycle } from "@/internal/domain/manager/chat/project-lifecycle.manager.js";
import { TdbcTransaction } from "@/internal/infra/tdbc/logic/transaction-helper.js";
import { Maintenance } from "@/internal/infra/task-scheduler/maintenance-registry.js";
import { ChatEntity } from "@/internal/domain/component/chat/rename-chat-entity.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { ErrorGuards } from "@/api/common/errors/guards.js";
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
 * Project service with VFS template copy on `copy`.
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
        const trimmed = name.trim();
        if (trimmed.length === 0) {
            return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { detail: "project name must not be empty" }));
        }
        const now = Date.now();
        const project: ChatProject = {
            id: Random.uuid(),
            name: trimmed,
            createdAtMs: now,
            updatedAtMs: now,
        };
        try {
            await this.deps.conn.transaction(async (tx) => {
                await ProjectLifecycle.createInTransaction(tx, project);
            });
        } catch (cause) {
            const domain = ErrorGuards.unwrapTxDomainError(cause);
            if (domain != null) return Result.err(domain);
            return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: cause instanceof Error ? cause.message : String(cause) }, { cause }));
        }
        return Result.ok(project);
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
        const unique = [...new Set(ids)];
        if (unique.length === 0) return Result.ok(undefined);
        // 事务回调内的域失败走「抛错回滚」；到 helper 边界收进 Err（过驱动事务边界后 AppError 被包进 TdbcError.cause）。
        const marked = await TdbcTransaction.runForResult(this.deps.conn, (tx) => ProjectLifecycle.deleteInTransaction(tx, unique));
        // 数据清理由 maintenance 的 purge-deleted 任务后台完成：事务提交成功后安排，
        // 调度器 setImmediate 脱离调用栈（同一任务、同一 after-commit 时机）；必须传
        // 根连接——事务连接在提交后失效，任务拿它跑会在驱动层报错。
        if (marked.ok) Maintenance.schedule(this.deps.conn, "purge-deleted");
        return marked;
    }

    async copy(id: string): Promise<Result<ChatProject, AppError>> {
        const source = await this.get(id);
        if (!source.ok) return source;
        const src = source.value;
        const sourceAgentConfigJson = await this.deps.projects.getAgentConfig(id);
        // 项目复制链（事务体）在 ProjectLifecycle；事务回调内必须用 tx 现造仓储
        //（外层根连接在事务持有连接互斥锁期间不可用，那是死锁不是报错）。
        const copy = await this.deps.conn.transaction(async (tx) => ProjectLifecycle.copyInTransaction(tx, { source: src, sourceAgentConfigJson }));
        return Result.ok(copy);
    }
}
