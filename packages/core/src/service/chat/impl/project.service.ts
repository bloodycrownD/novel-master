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
import { SessionFsServiceFactory, DeferredBlobGc } from "@/service/session-fs/create-session-fs-service.js";
import { SessionKkvServiceFactory } from "@/service/session-kkv/create-session-kkv-service.js";
import { DeferredFileCacheGc } from "@/domain/session-kkv/logic/deferred-file-cache-gc.js";
import { createSessionRunStateService } from "@/service/session-run-state/create-session-run-state-service.js";
import { SqliteSkillDisabledRuleRepository } from "@/domain/skills/repositories/impl/sqlite-skill-disabled-rule.repository.js";
import { ChatServiceFactory } from "../chat-service-factory.js";
import { SqliteWorkplaceRepository } from "@/domain/workplace/repositories/impl/sqlite-workplace.repository.js";
import { ErrorGuards } from "@/errors/guards.js";
import { LogFactory } from "@/infra/log/logger.js";

const log = LogFactory.create("project.service");

/** purgeDeleted 的单飞守卫槽：同一进程内并发调用共用同一次清理。 */
const purgeSlot = { inFlight: undefined as Promise<Result<number, AppError>> | undefined };

/** 该项目的全部会话（含子 agent 会话）：listByProject 只返顶层主会话，子会话需要 BFS 展开。 */
async function listAllSessions(conn: TdbcConnection, projectId: string): Promise<{ id: string }[]> {
    const r = ChatServiceFactory.createRepoDeps(conn);
    const all: { id: string }[] = [];
    const queue = [...await r.sessions.listByProject(projectId)];
    while (queue.length > 0) {
        const session = queue.shift()!;
        all.push(session);
        queue.push(...(await r.sessions.listByParentSession(session.id)));
    }
    return all;
}

import type { ProjectService } from "../project.port.js";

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
        await this.deps.projects.insert(project);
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

    purgeDeleted(): Promise<Result<number, AppError>> {
        if (purgeSlot.inFlight != null) return purgeSlot.inFlight;
        purgeSlot.inFlight = (async (): Promise<Result<number, AppError>> => {
            const conn = this.deps.conn;
            let purged = 0;
            let firstError: AppError | undefined;
            // 本轮处理过的不再重看：末尾复查被跳过的项目保留着标记，重看会死循环。
            const handled = new Set<string>();
            let batch = (await this.deps.projects.listDeleted()).filter((p) => !handled.has(p.id));
            while (batch.length > 0) {
                for (const project of batch) {
                    const id = project.id;
                    handled.add(id);
                    try {
                        // 每个会话一个小事务；中途被杀后重启从剩下的会话继续（已清的会话重复清是空操作）。
                        const purgedSessions = new Set<string>();
                        let pending = await listAllSessions(conn, id);
                        while (pending.length > 0) {
                            for (const session of pending) {
                                await conn.transaction(async (tx) => {
                                    const r = ChatServiceFactory.createRepoDeps(tx);
                                    await r.messages.deleteBySession(session.id);
                                    await SessionFsServiceFactory.deleteData(tx, id, session.id);
                                    await SessionKkvServiceFactory.create(tx).clearSession(session.id);
                                    // entry_id 化后会话独立 scope：session:{pid}:{sid}，前缀为"/"
                                    // 【勿换成 sweepRevisionsUnderScope】：该 scope 的 live ref 已由上面的
                                    // deleteSessionFsData 释放（RevisionRefCount.decrementLiveUnderScope），此行时 entry 仍在，
                                    // 再跑一次 decrement 会对同一批 live head 二次 -1，撞 vfs_revision 的
                                    // CHECK (ref_count >= 0) 抛 SQLITE_CONSTRAINT_CHECK → 整个事务回滚。
                                    await VfsTreeCopy.deletePrefix(r.vfs, `session:${id}:${session.id}`, "/");
                                    // workplace 的会话 scope 键是 session:{sid}，与 VFS 的 session:{pid}:{sid} 不是同一个键。
                                    await new SqliteWorkplaceRepository(tx).deleteScope(`session:${session.id}`);
                                });
                                purgedSessions.add(session.id);
                            }
                            // 标记之后仍可能有会话建到该项目下，清完这一批再列一次。
                            pending = (await listAllSessions(conn, id)).filter((s) => !purgedSessions.has(s.id));
                        }

                        const removed = await conn.transaction(async (tx) => {
                            const r = {...ChatServiceFactory.createRepoDeps(tx), revisions: new SqliteVfsRevisionRepository(tx)};
                            // 第二道防线：忙碌检查漏掉「标记之后才写运行状态行」的生成任务，这时保留标记等下一轮。
                            if (await createSessionRunStateService(tx).countActiveByProject(id) > 0) return false;
                            // run_state 表带 project_id 列，一条 DELETE 等价于逐会话清理
                            await createSessionRunStateService(tx).deleteByProject(id);
                            await r.sessions.deleteByProject(id);
                            // 项目 scope 只剩 template（会话都有自己的 scope）；技能负清单行一并清理，
                            // 避免留下指向已删项目的孤儿禁用行。
                            await new SqliteSkillDisabledRuleRepository(tx).removeScope(`project:${id}`);
                            // 项目 scope：copy/模板推送会在此 scope 下种下 ref_count=1 的 live-head
                            // revision（LiveHeadRevisionSeeder.seedUnderPrefix），裸 deleteVfsPrefix 只删 entry、
                            // 既不释放 live ref 也不 GC revision ⇒ 每「种下一次再删项目」就永久泄漏一批
                            // revision 行 + 其 blob（两条 GC 路径都选不中，deleteGlobalOrphans 只清
                            // ref_count <= 0 的 JOIN 孤儿）。改走 sweep：decrement → GC → 删 entry。
                            await VfsTreeCopy.sweepRevisionsUnderScope({ repo: r.vfs, revisionRepo: r.revisions, scopeKey: `project:${id}`, pathPrefix: "/" });
                            // 技能已重定位到独立 meta 域：scope_key 精确匹配，不补这条会留下
                            // project:{pid}:meta 的孤儿 entry 行（同样要 sweep，见上一条注释）
                            await VfsTreeCopy.sweepRevisionsUnderScope({ repo: r.vfs, revisionRepo: r.revisions, scopeKey: `project:${id}:meta`, pathPrefix: "/" });
                            await new SqliteWorkplaceRepository(tx).deleteScope(`project:${id}`);
                            return await r.projects.delete(id);
                        });
                        if (removed) purged += 1;
                    } catch (error) {
                        firstError ??= ErrorGuards.unwrapTxDomainError(error) ?? new AppError("INFRA_UNEXPECTED_ERROR", { detail: error instanceof Error ? error.message : String(error) }, { cause: error });
                        log.warn("已删项目清理失败（下次启动重试）", { error });
                    }
                }
                // 清理进行中新标记的项目要在这一次里清掉，不等下次启动。
                batch = (await this.deps.projects.listDeleted()).filter((p) => !handled.has(p.id));
            }
            // 无条件跑：上一轮若在项目行删除后、GC 前被杀，那批 blob 已没有别的入口回收。
            await DeferredBlobGc.run(conn).catch((error: unknown) => log.warn("已删项目清理后的 blob GC 失败", { error }));
            await DeferredFileCacheGc.run(conn).catch((error: unknown) => log.warn("已删项目清理后的文件缓存 GC 失败", { error }));
            return firstError == null ? Result.ok(purged) : Result.err(firstError);
        })().finally(() => {
            purgeSlot.inFlight = undefined;
        });
        return purgeSlot.inFlight;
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
            // entry_id 化后项目模板独立 scope：project:{id}，逻辑前缀为 "/"
            // 技能已重定位到独立 meta 域（project:{id}:meta），复制时单独整树拷贝
            // （D1：项目复制携带技能文件）；负清单行不往 VFS，需按 scope_key 显式复制。
            const contentStore = new SqliteVfsContentStore(tx);
            await VfsTreeCopy.copyTree({ repo: r.vfs, from: { scope: { scopeKey: `project:${id}` }, pathPrefix: "/" }, to: { scope: { scopeKey: `project:${copy.id}` }, pathPrefix: "/" }, contentStore });
            await VfsTreeCopy.copyTree({ repo: r.vfs, from: { scope: { scopeKey: `project:${id}:meta` }, pathPrefix: "/" }, to: { scope: { scopeKey: `project:${copy.id}:meta` }, pathPrefix: "/" }, contentStore });
            await new SqliteSkillDisabledRuleRepository(tx).copyScopeRules(`project:${id}`, `project:${copy.id}`);
            await LiveHeadRevisionSeeder.seedUnderPrefix({ entryRepo: r.vfs, revisionRepo: r.revisions, scopeKey: `project:${copy.id}`, pathPrefix: "/", contentStore });
            await LiveHeadRevisionSeeder.seedUnderPrefix({ entryRepo: r.vfs, revisionRepo: r.revisions, scopeKey: `project:${copy.id}:meta`, pathPrefix: "/", contentStore });
            return copy;
        });
        return Result.ok(await copyTransaction);
    }
}
