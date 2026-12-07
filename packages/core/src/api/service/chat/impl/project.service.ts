/**
 * Default project service.
 *
 * @module service/chat/impl/project.service
 */

import { Random } from "@/internal/common/random.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import type { ChatProject } from "@/internal/domain/model/chat/project.js";
import { DEFAULT_PROJECT_AGENT_CONFIG, type ProjectAgentConfig, type ProjectAgentConfigPatch } from "@/internal/domain/model/chat/project-agent-config.js";
import { projectAgentConfigSchema } from "@/internal/domain/model/chat/project-agent-config.schema.js";
import { AgentDefinitionValidator } from "@/internal/domain/component/agent/validate-agent-definition.js";
import type { ValidateAgentDefinitionOptions } from "@/internal/domain/component/agent/validate-agent-definition.js";
import type { ProjectRepository } from "@/internal/domain/repo/chat/port/project.port.js";
import type { SessionRepository } from "@/internal/domain/repo/chat/port/session.port.js";
import type { MessageRepository } from "@/internal/domain/repo/chat/port/message.port.js";
import type { VfsEntryRepository } from "@/internal/domain/repo/vfs/port/vfs-entry.port.js";
import { ProjectLifecycle } from "@/internal/domain/manager/chat/project-lifecycle.manager.js";
import { AppError } from "@/internal/errors/app-error.js";
import { Result } from "@/internal/errors/either.js";
import { SerializationDecode } from "@/internal/common/serialization/decode.js";
import { ErrorGuards } from "@/internal/errors/guards.js";
import type { ProjectService } from "../port.js";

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
        const trimmed = name.trim();
        if (trimmed.length === 0) {
            return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { detail: "project name must not be empty" }));
        }
        const existing = await this.get(id);
        if (!existing.ok) return existing;
        const updatedAtMs = Date.now();
        const updated = await this.deps.projects.updateName(id, trimmed, updatedAtMs);
        if (!updated) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `project not found: ${id}`, kind: "project", id }));
        }
        return Result.ok({ ...existing.value, name: trimmed, updatedAtMs });
    }

    async delete(ids: readonly string[]): Promise<Result<void, AppError>> {
        const unique = [...new Set(ids)];
        if (unique.length === 0) return Result.ok(undefined);
        // 事务回调内的域失败走「抛错回滚」；到本方法边界收进 Err（过驱动事务边界后 AppError 被包进 TdbcError.cause）。
        try {
            await this.deps.conn.transaction(async (tx) => {
                await ProjectLifecycle.deleteInTransaction(tx, unique);
            });
        } catch (cause) {
            const domain = ErrorGuards.unwrapTxDomainError(cause);
            if (domain != null) return Result.err(domain);
            return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: cause instanceof Error ? cause.message : String(cause) }, { cause }));
        }
        return Result.ok(undefined);
    }

    /**
   * @deprecated 项目智能体已下线，保留用于 DB 历史数据读取兼容。
   */
    async getAgentConfig(id: string): Promise<Result<ProjectAgentConfig, AppError>> {
        const r = await this.get(id);
        if (!r.ok) return Result.err(r.error);
        const json = await this.deps.projects.getAgentConfig(id);
        if (json == null) {
            return Result.ok(DEFAULT_PROJECT_AGENT_CONFIG);
        }
        return SerializationDecode.decode(JSON.parse(json), projectAgentConfigSchema);
    }

    /**
   * @deprecated 项目智能体已下线，保留用于 DB 历史数据读取兼容。
   */
    async updateAgentConfig(id: string, patch: ProjectAgentConfigPatch, options: ValidateAgentDefinitionOptions = {}): Promise<Result<ProjectAgentConfig, AppError>> {
        const r = await this.get(id);
        if (!r.ok) return Result.err(r.error);
        const current = await this.getAgentConfig(id);
        if (!current.ok) return current;
        const definition = patch.definition !== undefined ? patch.definition : current.value.definition;
        const merged: ProjectAgentConfig = {
            mode: patch.mode ?? current.value.mode,
            ...(definition === undefined ? {} : { definition }),
        };
        const wire = projectAgentConfigSchema.toWire(merged);
        if (!wire.ok) return Result.err(wire.error);
        const validated = SerializationDecode.decode(wire.value, projectAgentConfigSchema);
        if (!validated.ok) return validated;
        const config = validated.value;
        if (config.mode === "custom") {
            const validation = await AgentDefinitionValidator.validate(config.definition!, options);
            if (!validation.ok) return Result.err(validation.error);
        }
        const updatedAtMs = Date.now();
        // 纯 follow 且无草稿时存 NULL；否则存 wire JSON。toWire 门禁失败沿 Result.err 上递（五期门⑦）。
        let configJson: string | null = null;
        if (config.mode !== "follow" || config.definition != null) {
            const configWire = projectAgentConfigSchema.toWire(config);
            if (!configWire.ok) return Result.err(configWire.error);
            configJson = JSON.stringify(configWire.value);
        }
        const updated = await this.deps.projects.updateAgentConfig(id, configJson, updatedAtMs);
        if (!updated) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `project not found: ${id}`, kind: "project", id }));
        }
        return Result.ok(config);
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
