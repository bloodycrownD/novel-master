/**
 * Default project service.
 *
 * @module service/chat/impl/project.service
 */

import { Random } from "@/common/random.js";
import type { TdbcConnection } from "@/infra/tdbc/ports/connection.port.js";
import type { ChatProject } from "@/domain/chat/model/project.js";
import { DEFAULT_PROJECT_AGENT_CONFIG, type ProjectAgentConfig, type ProjectAgentConfigPatch } from "@/domain/chat/model/project-agent-config.js";
import { projectAgentConfigSchema } from "@/domain/chat/model/project-agent-config.schema.js";
import { AgentDefinitionValidator } from "@/domain/agent/logic/validate-agent-definition.js";
import type { ValidateAgentDefinitionOptions } from "@/domain/agent/logic/validate-agent-definition.js";
import type { ProjectRepository } from "@/domain/chat/repositories/project.port.js";
import type { SessionRepository } from "@/domain/chat/repositories/session.port.js";
import type { MessageRepository } from "@/domain/chat/repositories/message.port.js";
import type { VfsEntryRepository } from "@/domain/vfs/repositories/vfs-entry.port.js";
import { SqliteVfsContentStore } from "@/domain/vfs/content-store/impl/sqlite-vfs-content-store.js";
import { VfsTreeCopy } from "@/domain/vfs/logic/vfs-tree-copy.js";
import { LiveHeadRevisionSeeder } from "@/domain/vfs/logic/seed-live-head-revisions.js";
import { AppError } from "@/errors/app-error.js";
import { Result } from "@/errors/either.js";
import { SerializationDecode } from "@/common/serialization/decode.js";
import { SqliteVfsRevisionRepository } from "@/domain/vfs/repositories/impl/sqlite-vfs-revision.repository.js";
import { ParentDirs } from "@/domain/vfs/logic/ensure-parent-dirs.js";
import { createSessionRunStateService } from "@/service/session-run-state/create-session-run-state-service.js";
import { SqliteSkillDisabledRuleRepository } from "@/domain/skills/repositories/impl/sqlite-skill-disabled-rule.repository.js";
import { ChatServiceFactory } from "../chat-service-factory.js";
import { ErrorGuards } from "@/errors/guards.js";
import type { ProjectService } from "../project.port.js";

/** Dependencies for {@link DefaultProjectService}. */
interface ProjectServiceDeps {
    readonly conn: TdbcConnection;
    readonly projects: ProjectRepository;
    readonly sessions: SessionRepository;
    readonly messages: MessageRepository;
    readonly vfs: VfsEntryRepository;
}

/** 项目层三级同构目录行（prd.md:83-95 / 迁移体 §6.1 步骤 4 的补种集同口径）：项目根 + meta / workplace / sessions 三个子层。 */
async function ensureProjectDirs(vfs: VfsEntryRepository, projectId: string): Promise<void> {
    for (const dir of [`/projects/${projectId}`, `/projects/${projectId}/meta`, `/projects/${projectId}/workplace`, `/projects/${projectId}/sessions`]) {
        const ensured = await ParentDirs.ensureDir(vfs, dir);
        // nm-throw: keep — 事务回调内失败靠抛错回滚（同 delete / copy 的边界形态），方法边界收进 Err。
        if (!ensured.ok) throw ensured.error;
    }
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
        // 项目行与 VFS 三级同构目录行同一事务：目录行此前要等首个会话的
        // SessionWorkspaceInit（含父链）或首次写文件才建出，只建项目不建会话时
        // 文件浏览器列 /projects 看不到它。失败抛错整体回滚（同 delete 边界形态）。
        try {
            await this.deps.conn.transaction(async (tx) => {
                const r = ChatServiceFactory.createRepoDeps(tx);
                await r.projects.insert(project);
                await ensureProjectDirs(r.vfs, project.id);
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
                const r = ChatServiceFactory.createRepoDeps(tx);
                const alive = await r.projects.countAlive(unique);
                if (alive !== unique.length) {
                    throw new AppError("CHAT_NOT_FOUND", { detail: `project not found or already deleted: ${unique.join(",")}`, kind: "project", id: unique.join(",") });
                }
                const runStates = createSessionRunStateService(tx);
                for (const id of unique) {
                    if (await runStates.countActiveByProject(id) > 0) {
                        throw new AppError("PROJECT_BUSY");
                    }
                }
                await r.projects.markDeleted(unique, Date.now());
                // 留着 starting/running 行会在重启水合时生成幽灵 interrupted 单元。
                for (const id of unique) await runStates.deleteByProject(id);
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
        const copyTransaction = this.deps.conn.transaction(async (tx) => {
            const r = {...ChatServiceFactory.createRepoDeps(tx), revisions: new SqliteVfsRevisionRepository(tx)};
            const now = Date.now();
                // 副本名去重：依次尝试「原名 (copy)」「原名 (copy) 2」…，取第一个未被占用的。
                const taken = new Set((await r.projects.list()).map((p) => p.name));
                let name = `${src.name} (copy)`;
                for (let n = 2; taken.has(name); n += 1) {
                    name = `${src.name} (copy) ${n}`;
                }
                const copy: ChatProject = {
                    id: Random.uuid(),
                    name,
                createdAtMs: now,
                updatedAtMs: now,
            };
            await r.projects.insert(copy);
            if (sourceAgentConfigJson != null) {
                const clonedJson = JSON.stringify(JSON.parse(sourceAgentConfigJson));
                await r.projects.updateAgentConfig(copy.id, clonedJson, now);
            }
            // 副本同样先落三级同构目录行（空项目复制后文件浏览器也要能看到它），
            // 再做整树拷贝（copyTree 目录段跳过源根自身，目标根行由本步建出）。
            await ensureProjectDirs(r.vfs, copy.id);
            // 统一路径模型：项目模板 workplace 与 meta 各按绝对前缀整树拷贝
            // （D1：项目复制携带技能文件）；负清单行不往 VFS，需按 scope_key 显式复制。
            const contentStore = new SqliteVfsContentStore(tx);
            await VfsTreeCopy.copyTree({ repo: r.vfs, from: { pathPrefix: `/projects/${id}/workplace` }, to: { pathPrefix: `/projects/${copy.id}/workplace` }, contentStore });
            await VfsTreeCopy.copyTree({ repo: r.vfs, from: { pathPrefix: `/projects/${id}/meta` }, to: { pathPrefix: `/projects/${copy.id}/meta` }, contentStore });
            await new SqliteSkillDisabledRuleRepository(tx).copyScopeRules(`project:${id}`, `project:${copy.id}`);
            await LiveHeadRevisionSeeder.seedUnderPrefix({ entryRepo: r.vfs, revisionRepo: r.revisions, pathPrefix: `/projects/${copy.id}/workplace`, contentStore, source: "system" });
            await LiveHeadRevisionSeeder.seedUnderPrefix({ entryRepo: r.vfs, revisionRepo: r.revisions, pathPrefix: `/projects/${copy.id}/meta`, contentStore, source: "system" });
            return copy;
        });
        return Result.ok(await copyTransaction);
    }
}
