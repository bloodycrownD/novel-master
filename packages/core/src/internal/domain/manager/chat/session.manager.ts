/**
 * 会话管理器：SessionService 实现的沉没宿主（会话 CRUD / 模板拉推 / 异步复制 / 智能体配置）。
 *
 * 自 api/service/chat/impl/session.service 整体下沉（core-api-internal 阶段二裁定五）：
 * 方法体原样搬家只换宿主；应用侧经 api 门面 DefaultSessionService 转调本类，
 * 内部消费方（run-agent-turn 的建子会话等）直接注入本管理器。
 * 同域 SessionCopyMachine / SessionTreeDeletion 随迁同函数域，引用不变。
 *
 * @module domain/manager/chat/session.manager
 */

import { Random } from "@/internal/common/random.js";
import { ErrorGuards } from "@/internal/errors/guards.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import type { ChatSession } from "@/internal/domain/model/chat/session.js";
import type { SessionAgentConfig, SessionAgentConfigPatch } from "@/internal/domain/model/chat/session-agent-config.js";
import { sessionAgentConfigSchema } from "@/internal/domain/model/chat/session-agent-config.schema.js";
import type { ProjectRepository } from "@/internal/domain/repo/chat/port/project.port.js";
import type { SessionRepository } from "@/internal/domain/repo/chat/port/session.port.js";
import type { MessageRepository } from "@/internal/domain/repo/chat/port/message.port.js";
import type { VfsEntryRepository } from "@/internal/domain/repo/vfs/port/vfs-entry.port.js";
import { SessionCopyMachine } from "@/internal/domain/manager/chat/session-copy-machine.manager.js";
import { SessionTreeDeletion } from "@/internal/domain/manager/chat/session-tree-deletion.manager.js";
import { TemplatePullServiceFactory } from "@/internal/bootstrap/template/create-template-pull-service.js";
import { AppError } from "@/internal/errors/app-error.js";
import { Result } from "@/internal/errors/either.js";
import { SerializationDecode } from "@/internal/common/serialization/decode.js";
import { SessionKkvServiceFactory } from "@/internal/bootstrap/session-kkv/create-session-kkv-service.js";
import { SessionApiPromptTokenEntry } from "@/internal/domain/repo/tokenizer/session-api-prompt-token-store.js";
import { SessionWorkspaceInit } from "@/internal/domain/manager/template/initialize-session-workspace.manager.js";
import { AgentRunShared } from "@/internal/domain/manager/agent/agent-run-shared.manager.js";
import { ChatServiceFactory } from "@/internal/bootstrap/chat/chat-service-factory.js";

/** 永远写非 null wire JSON（agentId 必填，schema 校验已保证非空）。toWire 失败沿 `Result.err` 上递（五期门⑦）。 */
function serializeSessionAgentConfigForStorage(config: SessionAgentConfig): Result<string, AppError> {
    return sessionAgentConfigSchema.toWire(config).map((wire) => JSON.stringify(wire));
}

/** Dependencies for {@link DefaultSessionManager}. */
export interface SessionManagerDeps {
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
    /** agentId 缺失时回落 registry 第一个 agent（general 首位，按项目合并两层；缺省仅全局层）。 */
    readonly agentRegistry: {
        listAgentIds(projectId?: string): Promise<readonly string[]>;
    };
}

/**
 * Session manager; `create` copies project template into session VFS.
 */
export class DefaultSessionManager {
    constructor(private readonly deps: SessionManagerDeps) {}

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
        const agentIdResult = await AgentRunShared.resolveWorkspaceForNewSession({ state: this.deps.state, agentRegistry: this.deps.agentRegistry }, projectId);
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
   * 数据清理由 maintenance 的 purge-deleted 任务后台完成。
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
                await SessionTreeDeletion.deleteTrees(tx, unique);
            });
        } catch (cause) {
            const domain = ErrorGuards.unwrapTxDomainError(cause);
            if (domain != null) return Result.err(domain);
            // 非域异常（DB 故障等基础设施失败）包 INFRA 收进 Err：本方法承诺 Result，不再 reject。
            return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: cause instanceof Error ? cause.message : String(cause) }, { cause }));
        }
        return Result.ok(undefined);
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
        const copyTransaction = this.deps.conn.transaction(async (tx) => SessionCopyMachine.createPlaceholderInTransaction(tx, { source: src, placeholder }));
        return Result.ok(await copyTransaction);
    }

    /** nm-style: keep-public — SessionService 端口方法（runtime.sessions 跨端契约）；异步复制状态机权威在 SessionCopyMachine。 */
    resumeCopies(): Promise<Result<void, AppError>> {
        return SessionCopyMachine.resume({ conn: this.deps.conn, sessions: this.deps.sessions });
    }
}
