/**
 * Default session service.
 *
 * @module service/chat/impl/session.service
 */

import { Random } from "@/common/random.js";
import { ErrorGuards } from "@/errors/guards.js";
import type { TdbcConnection } from "@/infra/tdbc/ports/connection.port.js";
import type { ChatSession } from "@/domain/chat/model/session.js";
import type { SessionAgentConfig, SessionAgentConfigPatch } from "@/domain/chat/model/session-agent-config.js";
import { sessionAgentConfigSchema } from "@/domain/chat/model/session-agent-config.schema.js";
import type { ProjectRepository } from "@/domain/chat/repositories/project.port.js";
import type { SessionRepository } from "@/domain/chat/repositories/session.port.js";
import type { MessageRepository } from "@/domain/chat/repositories/message.port.js";
import type { VfsEntryRepository } from "@/domain/vfs/repositories/vfs-entry.port.js";
import { ForkCopySeeder } from "@/domain/chat/logic/fork-copy-seeder.js";
import { TdbcTransaction } from "@/infra/tdbc/logic/transaction-helper.js";
import { AbortError } from "@/domain/abort/logic/create-abort-error.js";
import { VfsTreeCopy } from "@/domain/vfs/logic/vfs-tree-copy.js";
import { SqliteVfsContentStore } from "@/domain/vfs/content-store/impl/sqlite-vfs-content-store.js";
import { TemplatePullServiceFactory } from "@/service/template/create-template-pull-service.js";
import { AppError } from "@/errors/app-error.js";
import { Result } from "@/errors/either.js";
import { SerializationDecode } from "@/common/serialization/decode.js";
import { SessionFsServiceFactory, DeferredBlobGc } from "@/service/session-fs/create-session-fs-service.js";
import { SessionKkvServiceFactory } from "@/service/session-kkv/create-session-kkv-service.js";
import { SessionApiPromptTokenEntry } from "@/infra/tokenizer/logic/session-api-prompt-token-store.js";
import { DeferredFileCacheGc } from "@/domain/session-kkv/logic/deferred-file-cache-gc.js";
import { createSessionRunStateService } from "@/service/session-run-state/create-session-run-state-service.js";
import { SessionWorkspaceInit } from "@/service/template/logic/initialize-session-workspace.js";
import { AgentRunShared } from "@/service/agent/logic/agent-run-shared.js";
import { SqliteWorkplaceRepository } from "@/domain/workplace/repositories/impl/sqlite-workplace.repository.js";
import { LogFactory } from "@/infra/log/logger.js";
import { ChatServiceFactory } from "../chat-service-factory.js";
import type { SessionService } from "../session.port.js";

const log = LogFactory.create("session.service");

/** purgeDeleted 的单飞守卫槽：同一进程内并发调用共用同一次清理。 */
const purgeSlot = { inFlight: undefined as Promise<Result<number, AppError>> | undefined };

/** resumeCopies 的单飞守卫槽：同一进程内并发调用共用同一轮续做。 */
const resumeSlot = { inFlight: undefined as Promise<Result<void, AppError>> | undefined };

/** 异步复制每批事务的消息条数：小事务不给写锁长占库（spec §总体方案 A）。 */
const COPY_BATCH_SIZE = 200;

/** 永远写非 null wire JSON（agentId 必填，schema 校验已保证非空）。toWire 失败沿 `Result.err` 上递（五期门⑦）。 */
function serializeSessionAgentConfigForStorage(config: SessionAgentConfig): Result<string, AppError> {
    return sessionAgentConfigSchema.toWire(config).map((wire) => JSON.stringify(wire));
}

/** 会话与其全部子孙的 id（不过滤已标记行）：软删标记与 run_state 清理都按这棵树执行。 */
async function collectSubtreeIds(sessions: SessionRepository, roots: readonly string[]): Promise<string[]> {
    const all: string[] = [];
    const queue = [...roots];
    while (queue.length > 0) {
        const id = queue.shift()!;
        all.push(id);
        for (const child of await sessions.listAllByParentSession(id)) {
            queue.push(child.id);
        }
    }
    return all;
}

/** Dependencies for {@link DefaultSessionService}. */
interface SessionServiceDeps {
    readonly conn: TdbcConnection;
    readonly projects: ProjectRepository;
    readonly sessions: SessionRepository;
    readonly messages: MessageRepository;
    readonly vfs: VfsEntryRepository;
    /** 用于新建会话时读 workspace 当前 agentId + modelId。 */
    readonly state: {
        getCurrentAgentId(): Promise<Result<string | undefined, AppError>>;
        getCurrentModelId(): Promise<Result<string | undefined, AppError>>;
    };
    /** agentId 缺失时回落 registry 第一个 agent。 */
    readonly agentRegistry: {
        listAgentIds(): Promise<readonly string[]>;
    };
}

/**
 * Session service; `create` copies project template into session VFS.
 */
export class DefaultSessionService implements SessionService {
    constructor(private readonly deps: SessionServiceDeps) {}

    async listByProject(projectId: string): Promise<Result<ChatSession[], AppError>> {
        const project = await this.deps.projects.findById(projectId);
        if (project == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `project not found: ${projectId}`, kind: "project", id: projectId }));
        }
        return Result.ok(await this.deps.sessions.listByProject(projectId));
    }

    async listByParentSession(parentSessionId: string): Promise<Result<ChatSession[], AppError>> {
        if (await this.deps.sessions.findById(parentSessionId) == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${parentSessionId}`, kind: "session", id: parentSessionId }));
        }
        return Result.ok(await this.deps.sessions.listByParentSession(parentSessionId));
    }

    async get(id: string): Promise<Result<ChatSession, AppError>> {
        const session = await this.deps.sessions.findById(id);
        if (session == null || await this.deps.sessions.isDeleted(id)) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${id}`, kind: "session", id }));
        }
        return Result.ok(session);
    }

    async create(projectId: string, title?: string | null): Promise<Result<ChatSession, AppError>> {
        const project = await this.deps.projects.findById(projectId);
        if (project == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `project not found: ${projectId}`, kind: "project", id: projectId }));
        }
        // 复制 workspace 当前 agentId + modelId 落到新会话；agentId 缺失回落 registry 首项。
        // 读取放在事务外：state / agentRegistry 走的是另一套表，不需要在 chat_session 事务内同步。
        const agentIdResult = await AgentRunShared.resolveWorkspaceForNewSession({ state: this.deps.state, agentRegistry: this.deps.agentRegistry });
        if (!agentIdResult.ok) return Result.err(agentIdResult.error);
        const agentId = agentIdResult.value;
        if (agentId == null || agentId === "") {
            return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { descriptor: { key: "error.chat.session_create_agent_missing" } }));
        }
        const currentModel = await this.deps.state.getCurrentModelId();
        if (!currentModel.ok) return Result.err(currentModel.error);
        const workspaceModelId = currentModel.value;
        const config: SessionAgentConfig = workspaceModelId == null || workspaceModelId === "" ? { agentId } : { agentId, modelId: workspaceModelId };
        const serialized = serializeSessionAgentConfigForStorage(config);
        if (!serialized.ok) return Result.err(serialized.error);
        const configJson = serialized.value;
        const createTransaction = this.deps.conn.transaction(async (tx) => {
            const r = ChatServiceFactory.createRepoDeps(tx);
            const now = Date.now();
            const session: ChatSession = {
                id: Random.uuid(),
                projectId,
                title: title ?? null,
                parentSessionId: null,
                createdAtMs: now,
                updatedAtMs: now,
                deletedAtMs: null,
                copyStatus: null,
                copySourceSessionId: null,
                copySourceSeq: null,
            };
            await r.sessions.insert(session);
            await SessionWorkspaceInit.initialize(tx, projectId, session.id, {
                clearCheckpoints: false,
            });
            await r.sessions.setSessionAgentConfig(session.id, configJson, now);
            return session;
        });
        return Result.ok(await createTransaction);
    }

    async createSubSession(parentSessionId: string, projectId: string, title?: string | null): Promise<Result<ChatSession, AppError>> {
        // 子会话不初始化任何工作区：文件只有一个工作区（父 session VFS），子 agent
        // 的工具操作由 runChildAgent 装配期直接指向父 session scope。这里只 insert
        // session 记录（带 parentSessionId），不碰 VFS / KKV。
        //
        // 父 session 校验在事务外读（对齐主 session create 的风格：校验在事务外）。
        const parent = await this.deps.sessions.findById(parentSessionId);
        if (parent == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${parentSessionId}`, kind: "session", id: parentSessionId }));
        }
        if (parent.projectId !== projectId) {
            return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { detail: `createSubSession: parent projectId ${parent.projectId} !== ${projectId}` }));
        }
        const now = Date.now();
        const session: ChatSession = {
            id: Random.uuid(),
            projectId,
            title: title ?? null,
            parentSessionId,
            createdAtMs: now,
            updatedAtMs: now,
            deletedAtMs: null,
            copyStatus: null,
            copySourceSessionId: null,
            copySourceSeq: null,
        };
        await this.deps.sessions.insert(session);
        return Result.ok(session);
    }

    async rename(id: string, title: string): Promise<Result<ChatSession, AppError>> {
        const trimmed = title.trim();
        if (trimmed.length === 0) {
            return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { detail: "session title must not be empty" }));
        }
        const existing = await this.get(id);
        if (!existing.ok) return existing;
        const updatedAtMs = Date.now();
        const updated = await this.deps.sessions.updateTitle(id, trimmed, updatedAtMs);
        if (!updated) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${id}`, kind: "session", id }));
        }
        return Result.ok({ ...existing.value, title: trimmed, updatedAtMs });
    }

    /**
   * 批量软删除：事务内守卫（存在性 + 整树无生成中）通过后整树标记，
   * 数据清理由 {@link purgeDeleted} 后台完成。
   *
   * 整批成功或整批失败：任一 id 不存在 / 已标记，或树内任一会话仍处于
   * starting/running，整个事务回滚，一个会话都不标记。
   */
    async delete(ids: readonly string[]): Promise<Result<void, AppError>> {
        const unique = [...new Set(ids)];
        if (unique.length === 0) return Result.ok(undefined);
        // 事务回调内的域失败走「抛错回滚」；到本方法边界把**域失败**收进 Err——
        // 签名承诺 Result，调用方按 `!r.ok` 消费（RB4b 边界转码，
        // ErrorGuards.unwrapTxDomainError：过驱动事务边界后 AppError 被包进 TdbcError.cause）。
        try {
            await this.deps.conn.transaction(async (tx) => {
                const r = ChatServiceFactory.createRepoDeps(tx);
                const alive = await r.sessions.countAlive(unique);
                if (alive !== unique.length) {
                    throw new AppError("CHAT_NOT_FOUND", { detail: `session not found or already deleted: ${unique.join(",")}`, kind: "session", id: unique.join(",") });
                }
                // 整树展开（不过滤已删行）后一次计数判忙碌；命中再逐树定位第一个生成中（starting/running）的会话 id。
                const treeIds = await collectSubtreeIds(r.sessions, unique);
                const runStates = createSessionRunStateService(tx);
                if (await runStates.countActiveBySessionIds(treeIds) > 0) {
                    let busyId: string | undefined;
                    for (const root of unique) {
                        for (const id of await collectSubtreeIds(r.sessions, [root])) {
                            const state = await runStates.get(id);
                            if (state != null && (state.status === "starting" || state.status === "running")) {
                                busyId = id;
                                break;
                            }
                        }
                        if (busyId != null) break;
                    }
                    if (busyId == null) {
                        // nm-throw: keep — 事务内失败必须抛错驱动回滚：计数>0 却定位不到生成中的会话，是读与计数之间行被并发改写的不变量破坏；静默放行会误删生成中的会话
                        throw new AppError("INFRA_UNEXPECTED_ERROR", { detail: "countActiveBySessionIds > 0 but no starting/running session found" });
                    }
                    throw new AppError("SESSION_BUSY", { detail: `session still generating: ${busyId}`, id: busyId });
                }
                await r.sessions.markDeleted(treeIds, Date.now());
                // 留着 settled 行会在重启水合时生成幽灵 interrupted 单元（项目 delete 同款）。
                for (const id of treeIds) await runStates.deleteBySession(id);
            });
        } catch (cause) {
            const domain = ErrorGuards.unwrapTxDomainError(cause);
            if (domain != null) return Result.err(domain);
            // 非域异常（DB 故障等基础设施失败）包 INFRA 收进 Err：本方法承诺 Result，不再 reject。
            return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: cause instanceof Error ? cause.message : String(cause) }, { cause }));
        }
        return Result.ok(undefined);
    }

    /**
   * 清单个会话的全部数据**与行**：{@link purgeSessionData} 之外再删 chat_session 行。
   *
   * 行可能已被项目 purge 连带硬删（软删标记期间项目被清理）：按 id 删除落空是
   * 合法空操作，不视为失败——软删路径的「根行删不到」不再像旧硬删那样抛
   * CHAT_NOT_FOUND，整树标记的存在性由 delete 事务的 countAlive 守卫承担。
   *
   * 必须在事务内调。
   */
    // nm-style: keep-public — purgeSessionData + 删行两步的复合收口，幂等与软删语义由 jsdoc 承载；调用点在 purgeDeleted 的每会话事务里
    private async purgeSessionCompletely(tx: TdbcConnection, session: ChatSession): Promise<void> {
        await this.purgeSessionData(tx, session);
        await ChatServiceFactory.createRepoDeps(tx).sessions.delete(session.id);
    }

    /**
   * 清单个会话的数据（**不含** chat_session 行）：messages / session-fs / kkv /
   * run_state / VFS 前缀 / workplace 会话 scope。
   *
   * 行缺失时各项都是按 id 的空操作——异步复制重做（resumeCopies 步骤 2）靠它
   * 幂等清占位残留。必须在事务内调。
   */
    private async purgeSessionData(tx: TdbcConnection, session: ChatSession): Promise<void> {
        const r = ChatServiceFactory.createRepoDeps(tx);
        await r.messages.deleteBySession(session.id);
        await SessionFsServiceFactory.deleteData(tx, session.projectId, session.id);
        await SessionKkvServiceFactory.create(tx).clearSession(session.id);
        // 同事务清 run_state 行：留着孤儿 starting/running 行会在重启水合时生成幽灵 interrupted 单元。
        await createSessionRunStateService(tx).deleteBySession(session.id);
        await VfsTreeCopy.deletePrefix(r.vfs, `session:${session.projectId}:${session.id}`, "/");
        // workplace 的会话 scope 键是 session:{sid}，与 VFS 的 session:{pid}:{sid} 不是同一个键。
        await new SqliteWorkplaceRepository(tx).deleteScope(`session:${session.id}`);
    }

    /**
   * 后台清理全部已软删的会话：单飞；`listDeleted` 即队列；每会话一个小事务
   * （中途被杀后重启从剩下的会话继续，已清的会话重复清是空操作）；末尾调度
   * 两个 GC，与项目 purge 同款。
   */
    purgeDeleted(): Promise<Result<number, AppError>> {
        if (purgeSlot.inFlight != null) return purgeSlot.inFlight;
        purgeSlot.inFlight = (async (): Promise<Result<number, AppError>> => {
            const conn = this.deps.conn;
            let purged = 0;
            let firstError: AppError | undefined;
            // 本轮处理过的不再重看：末尾复查被跳过的会话保留着标记，重看会死循环。
            const handled = new Set<string>();
            let batch = (await this.deps.sessions.listDeleted()).filter((s) => !handled.has(s.id));
            while (batch.length > 0) {
                for (const session of batch) {
                    handled.add(session.id);
                    try {
                        await conn.transaction(async (tx) => {
                            await this.purgeSessionCompletely(tx, session);
                        });
                        purged += 1;
                    } catch (error) {
                        firstError ??= ErrorGuards.unwrapTxDomainError(error) ?? new AppError("INFRA_UNEXPECTED_ERROR", { detail: error instanceof Error ? error.message : String(error) }, { cause: error });
                        log.warn("已删会话清理失败（下次启动重试）", { error });
                    }
                }
                // 清理进行中新标记的会话要在这一次里清掉，不等下次启动。
                batch = (await this.deps.sessions.listDeleted()).filter((s) => !handled.has(s.id));
            }
            // 无条件跑：标记与清理之间被杀的会话，其 blob 与缓存 blob 只剩这里能回收。
            await DeferredBlobGc.run(conn).catch((error: unknown) => log.warn("已删会话清理后的 blob GC 失败", { error }));
            await DeferredFileCacheGc.run(conn).catch((error: unknown) => log.warn("已删会话清理后的文件缓存 GC 失败", { error }));
            return firstError == null ? Result.ok(purged) : Result.err(firstError);
        })().finally(() => {
            purgeSlot.inFlight = undefined;
        });
        return purgeSlot.inFlight;
    }

    /** nm-style: keep-public — SessionService 端口方法（runtime.sessions 跨端契约）；树复制权威在 TemplatePullService。 */
    async pullSessionTemplate(sessionId: string): Promise<Result<void, AppError>> {
        return TemplatePullServiceFactory.create(this.deps.conn).pullSessionTemplate(sessionId);
    }

    /** nm-style: keep-public — SessionService 端口方法（runtime.sessions 跨端契约）；树复制权威在 TemplatePullService。 */
    async pushSessionTemplate(sessionId: string): Promise<Result<void, AppError>> {
        return TemplatePullServiceFactory.create(this.deps.conn).pushSessionTemplate(sessionId);
    }

    async getComposerDraftJson(id: string): Promise<Result<string | null, AppError>> {
        const r = await this.get(id);
        if (!r.ok) return Result.err(r.error);
        return Result.ok(await this.deps.sessions.getComposerDraftJson(id));
    }

    async setComposerDraftJson(id: string, draftJson: string | null): Promise<Result<boolean, AppError>> {
        const r = await this.get(id);
        if (!r.ok) return Result.err(r.error);
        return Result.ok(await this.deps.sessions.setComposerDraftJson(id, draftJson));
    }

    async getSessionAgentConfig(id: string): Promise<Result<SessionAgentConfig, AppError>> {
        const r = await this.get(id);
        if (!r.ok) return Result.err(r.error);
        const json = await this.deps.sessions.getSessionAgentConfig(id);
        if (json == null) {
            // migration 后不应有 NULL；这里视为已知失败走返回值，提示运行 session-agent-config-v2。
            return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { detail: "session agent config missing, run migration session-agent-config-v2" }));
        }
        return SerializationDecode.decode(JSON.parse(json), sessionAgentConfigSchema);
    }

    async updateSessionAgentConfig(id: string, patch: SessionAgentConfigPatch): Promise<Result<SessionAgentConfig, AppError>> {
        const r = await this.get(id);
        if (!r.ok) return Result.err(r.error);
        // partial overlay merge：拿当前配置当基线，patch 里只覆盖出现的字段。
        const baseline = await this.getSessionAgentConfig(id);
        if (!baseline.ok) return baseline;
        // agentId：不传或空串都当作「保持」，传非空串才覆盖。
        const agentId = patch.agentId != null && patch.agentId !== "" ? patch.agentId : baseline.value.agentId;
        // modelId：undefined 保持当前；null 清除；非空串覆盖。
        let modelId: string | undefined;
        if (patch.modelId === undefined) {
            modelId = baseline.value.modelId;
        } else if (patch.modelId === null) {
            modelId = undefined;
        } else {
            modelId = patch.modelId;
        }
        const merged: SessionAgentConfig = modelId == null ? { agentId } : { agentId, modelId };
        // merge 完走 schema 校验（agentId 必填）+ 规范化（含 strict）。
        const wire = sessionAgentConfigSchema.toWire(merged);
        if (!wire.ok) return Result.err(wire.error);
        const validated = SerializationDecode.decode(wire.value, sessionAgentConfigSchema);
        if (!validated.ok) return validated;
        const config = validated.value;
        const updatedAtMs = Date.now();
        const configJson = serializeSessionAgentConfigForStorage(config);
        if (!configJson.ok) return Result.err(configJson.error);
        const updated = await this.deps.sessions.setSessionAgentConfig(id, configJson.value, updatedAtMs);
        if (!updated) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${id}`, kind: "session", id }));
        }
        // 会话级「切 Agent / 切模型」改变了 prompt 的 system 段与 layout：旧的
        // api 占用按 savedModelId 指纹兜不住 agentId 变更，会以 api 口径（跳掉
        // 0.85 安全垫）继续参与阈值判定，而且已落库 KKV、跨重启继续生效。
        // 读口没有任何 agent 指纹可作第二道防线，正确性完全依赖这一个挂点。
        // 口径收窄：只比较 overlay merge 前后真正变化的字段，避免把「patch 里
        // 出现但值相同」的无效写也清掉（那会让收窄白写，还多一次 KKV 写）。
        if (config.agentId !== baseline.value.agentId || config.modelId !== baseline.value.modelId) {
            await SessionApiPromptTokenEntry.invalidate(SessionKkvServiceFactory.create(this.deps.conn), id);
        }
        return Result.ok(config);
    }

    /**
   * 异步复制：校验来源后落一个 `copying` 占位会话（记来源 id 与 `MAX(seq)` 边界），
   * **不复制任何数据**——界面即刻可显示占位，实际复制由 {@link resumeCopies}
   * 后台分批完成，不再长时间占用数据库。
   *
   * @remarks **不**复制 `session_kkv_entry`；新会话侧 kkv 为空，首次拼装重建。
   * agent_config_json 直接复制源会话原始 JSON。composer_draft_json 维持现状不复制。
   */
    async copy(id: string): Promise<Result<ChatSession, AppError>> {
        const source = await this.get(id);
        if (!source.ok) return Result.err(source.error);
        const src = source.value;
        // 占位自身（或 failed 的半成品）不能作为复制来源。
        if (src.copyStatus != null) {
            return Result.err(new AppError("SESSION_COPYING", { detail: `session is being copied: ${id}` }));
        }
        // 复制边界 = 来源当前 MAX(seq)：之后来源的新消息不带走（nextSeq - 1，空会话为 0）。
        // 事务外读：repo 绑 `this.deps.conn`（不是 tx）——在事务回调里用外层 conn
        // 会撞驱动层 AsyncMutex 不可重入，那是死锁不是报错。
        const boundarySeq = (await this.deps.messages.nextSeq(src.id)) - 1;
        const now = Date.now();
        const placeholder: ChatSession = {
            id: Random.uuid(),
            projectId: src.projectId,
            title: src.title == null ? null : `${src.title} (copy)`,
            // P2-13：fork/copy 出的是独立主会话，不继承源会话的 parent 关系。
            parentSessionId: null,
            createdAtMs: now,
            updatedAtMs: now,
            deletedAtMs: null,
            copyStatus: "copying",
            copySourceSessionId: src.id,
            copySourceSeq: boundarySeq,
        };
        const copyTransaction = this.deps.conn.transaction(async (tx) => {
            // 事务回调里出现的每一个 repo 都必须来自 tx。
            const r = ChatServiceFactory.createRepoDeps(tx);
            await r.sessions.insert(placeholder);
            // agent_config_json：继承源会话配置（v2 后 agentId 必填，源不会是 NULL）。
            const sourceAgentConfigJson = await r.sessions.getSessionAgentConfig(src.id);
            if (sourceAgentConfigJson != null) {
                await r.sessions.setSessionAgentConfig(placeholder.id, sourceAgentConfigJson, now);
            }
            return placeholder;
        });
        return Result.ok(await copyTransaction);
    }

    /**
   * 续做全部 `copying` 占位（单飞）。每个任务的步骤见 {@link runCopyTask}；
   * 任一任务失败该占位标 `failed` 并继续下一个，整体返回首个错误（不自动重试
   * `failed`）。整轮结束（含清理分支）调度两个 GC，与 purgeDeleted 对齐。
   */
    resumeCopies(): Promise<Result<void, AppError>> {
        if (resumeSlot.inFlight != null) return resumeSlot.inFlight;
        resumeSlot.inFlight = (async (): Promise<Result<void, AppError>> => {
            const conn = this.deps.conn;
            let firstError: AppError | undefined;
            const tasks = await this.deps.sessions.listByCopyStatus("copying");
            for (const placeholder of tasks) {
                try {
                    await this.runCopyTask(placeholder);
                } catch (error) {
                    firstError ??= ErrorGuards.unwrapTxDomainError(error) ?? new AppError("INFRA_UNEXPECTED_ERROR", { detail: error instanceof Error ? error.message : String(error) }, { cause: error });
                    log.warn("会话异步复制失败（占位标记为 failed，不自动重试）", { sessionId: placeholder.id, error });
                    try {
                        await conn.transaction(async (tx) => {
                            await ChatServiceFactory.createRepoDeps(tx).sessions.setCopyStatus(placeholder.id, "failed");
                        });
                    } catch (markError) {
                        log.warn("复制失败态标记也失败（重启后 resumeCopies 重做）", { sessionId: placeholder.id, error: markError });
                    }
                }
            }
            await DeferredBlobGc.run(conn).catch((error: unknown) => log.warn("异步复制收尾的 blob GC 失败", { error }));
            await DeferredFileCacheGc.run(conn).catch((error: unknown) => log.warn("异步复制收尾的文件缓存 GC 失败", { error }));
            return firstError == null ? Result.ok(undefined) : Result.err(firstError);
        })().finally(() => {
            resumeSlot.inFlight = undefined;
        });
        return resumeSlot.inFlight;
    }

    /**
   * 单个复制任务的六步流程：
   * 1. 来源不在用 / 占位行已不存在 → 清占位残留；行还在则标记删除，任务结束。
   * 2. 从头重做：先清占位残留（幂等，重启续做不靠游标——清理一律按 id，行已不存在时是空操作）。
   * 3. 事务 1（会话级一次性）：VFS 树复制 + live-head revision + workplace copyScope。
   * 4. 事务 2..n：按边界内 seq 分批（每批 {@link COPY_BATCH_SIZE} 条）插入消息并按批播种
   *    checkpoint；复查放在每批的事务内（来源在用、占位行存在且未标记删除），不满足则
   *    回滚本批、走步骤 1 的清理后结束（不算失败）。
   * 5. 末事务：清复制态（占位转普通会话）。
   * 6. 任一步抛错：占位标 `failed`（由 {@link resumeCopies} 统一收口），继续下一个任务。
   */
    // nm-style: keep-local — 六步后台复制任务体，与 resumeCopies 的触发点分离是结构需要；内联会把触发流程淹没
    private async runCopyTask(placeholder: ChatSession): Promise<void> {
        const conn = this.deps.conn;
        const sourceId = placeholder.copySourceSessionId;
        const boundarySeq = placeholder.copySourceSeq ?? 0;
        // 来源在用 = 行存在且未标记删除；占位就绪 = 行存在且仍在 copying（未被标记删除/硬删）。
        // 事务回调内禁止用根 conn（tdbc mutex 不可重入），复查一律走 tx 内仓储——
        // 复查谓词按传入仓储参数化，事务外绑根连接、事务内绑 tx。
        const sourceAliveVia = async (sessions: SessionRepository): Promise<boolean> => {
            if (sourceId == null) return false;
            return await sessions.findById(sourceId) != null && !(await sessions.isDeleted(sourceId));
        };
        const placeholderCopyingVia = async (sessions: SessionRepository): Promise<boolean> => {
            const found = await sessions.findById(placeholder.id);
            return found != null && found.copyStatus === "copying" && found.deletedAtMs == null;
        };
        /** 步骤 1 / 复查失败的共同收尾：清残留；行还在则标记删除（不算复制失败）。 */
        const cancelPlaceholder = async (): Promise<void> => {
            await conn.transaction(async (tx) => {
                await this.purgeSessionData(tx, placeholder);
            });
            if (await this.deps.sessions.findById(placeholder.id) != null) {
                await conn.transaction(async (tx) => {
                    await ChatServiceFactory.createRepoDeps(tx).sessions.markDeleted([placeholder.id], Date.now());
                });
            }
        };

        if (sourceId == null || !(await sourceAliveVia(this.deps.sessions)) || !(await placeholderCopyingVia(this.deps.sessions))) {
            await cancelPlaceholder();
            return;
        }

        try {
            // 步骤 2：清占位残留（幂等）。
            await conn.transaction(async (tx) => {
                await this.purgeSessionData(tx, placeholder);
            });

            // 步骤 3：VFS 树复制 + revision + workplace scope，会话级一次性。
            await conn.transaction(async (tx) => {
                const r = ChatServiceFactory.createRepoDeps(tx);
                // 事务边界（平台协议例外）：中断/失败必须抛错驱动整体回滚。
                const vfsCopied = await VfsTreeCopy.copyTree({ repo: r.vfs, from: { scope: { scopeKey: `session:${placeholder.projectId}:${sourceId}` }, pathPrefix: "/" }, to: { scope: { scopeKey: `session:${placeholder.projectId}:${placeholder.id}` }, pathPrefix: "/" }, contentStore: new SqliteVfsContentStore(tx) });
                if (vfsCopied.kind === "failed") throw vfsCopied.error;
                if (vfsCopied.kind !== "completed") throw AbortError.create();
                await TdbcTransaction.unwrapOrRollback(await ForkCopySeeder.prepareTarget(tx, { projectId: placeholder.projectId, sourceSessionId: sourceId, targetSessionId: placeholder.id }));
            });

            // 步骤 4：边界内消息全量读在事务外（与旧 copy 的「读在事务外」形状一致），
            // 分批小事务写入；每批事务内用 tx 仓储复查，来源/占位中途被删则整体取消。
            const sourceRead = await ChatServiceFactory.createRepoDeps(this.deps.conn).messages.listBySessionUpToSeq(sourceId, boundarySeq);
            // nm-throw: keep — 异步复制任务返回 void，无 Result 通道可改；边界读失败必须抛错，由 resumeCopies 统一收口转占位 failed
            if (sourceRead.kind === "failed") throw sourceRead.error;
            if (sourceRead.kind !== "completed") throw AbortError.create();
            for (let offset = 0; offset < sourceRead.value.length; offset += COPY_BATCH_SIZE) {
                const batch = sourceRead.value.slice(offset, offset + COPY_BATCH_SIZE).map((msg) => ({ ...msg, id: Random.uuid(), sessionId: placeholder.id }));
                await conn.transaction(async (tx) => {
                    const r = ChatServiceFactory.createRepoDeps(tx);
                    if (!(await sourceAliveVia(r.sessions)) || !(await placeholderCopyingVia(r.sessions))) {
                        throw new CopyCancelledError();
                    }
                    await TdbcTransaction.unwrapOrRollback(await ForkCopySeeder.seedMessages(tx, { projectId: placeholder.projectId, targetSessionId: placeholder.id, messages: batch }));
                });
            }

            // 步骤 5：复制完成，占位转普通会话。
            await conn.transaction(async (tx) => {
                await ChatServiceFactory.createRepoDeps(tx).sessions.clearCopyState(placeholder.id);
            });
        } catch (error) {
            // 复查发现来源/占位中途被删：走步骤 1 的清理收尾，不算复制失败（不标 failed）。
            if (error instanceof CopyCancelledError) {
                await cancelPlaceholder();
                return;
            }
            // nm-throw: keep — 非取消错误原样上抛交 resumeCopies 收口（占位标 failed），吞掉会丢失败原因
            throw error;
        }
    }
}

/** 复制任务的取消哨兵：复查发现来源/占位中途被删时抛出；runCopyTask 外层转清理收尾，不算失败。 */
class CopyCancelledError extends Error {
    constructor() {
        super("copy cancelled: source or placeholder removed mid-copy");
    }
}
