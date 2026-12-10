/**
 * 会话管理器：SessionService 实现的沉没宿主（会话 CRUD / 模板拉推 / 异步复制 / 智能体配置）。
 *
 * 自 api/service/chat/impl/session.service 整体下沉（core-api-internal 阶段二裁定五）：
 * 方法体原样搬家只换宿主；应用侧经 api 门面 DefaultSessionService 转调本类，
 * 内部消费方（run-agent-turn 的建子会话等）直接注入本管理器。
 * 同域会话复制状态机随迁同函数域（构造体绑 ops），引用不变。
 *
 * @module domain/manager/chat/session.manager
 */

import { Random } from "@/api/common/random.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { TdbcTransaction } from "@/internal/infra/tdbc/logic/transaction-helper.js";
import type { ChatSession } from "@/api/model/chat/session.js";
import type { SessionAgentConfig, SessionAgentConfigPatch } from "@/api/model/chat/session-agent-config.js";
import { sessionAgentConfigSchema } from "@/internal/domain/model/chat/session-agent-config.schema.js";
import type { ProjectRepository } from "@/internal/domain/repo/chat/port/project.port.js";
import type { SessionRepository } from "@/internal/domain/repo/chat/port/session.port.js";
import type { MessageRepository } from "@/internal/domain/repo/chat/port/message.port.js";
import type { VfsEntryRepository } from "@/internal/domain/repo/vfs/port/vfs-entry.port.js";
import { createSessionCopyOps, type SessionCopyOps } from "@/internal/domain/manager/chat/session-copy-machine.manager.js";
import { SqliteSessionRepository } from "@/internal/domain/repo/chat/impl/sqlite-session.repository.js";
import { SqliteSessionRunStateRepository } from "@/internal/domain/repo/session-run-state/impl/sqlite-session-run-state.repository.js";
import { Maintenance } from "@/internal/infra/task-scheduler/maintenance-registry.js";
import { ChatEntity } from "@/internal/domain/component/chat/rename-chat-entity.js";
import { SessionDefaultTitle } from "@/internal/domain/component/chat/session-default-title.js";
import { DefaultTemplatePullService } from "@/internal/domain/manager/template/template-pull.manager.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { SerializationDecode } from "@/api/common/serialization/decode.js";
import { createSessionKkvService } from "@/internal/domain/repo/session-kkv/create-session-kkv-service.js";
import { SessionApiPromptTokenEntry } from "@/internal/domain/repo/tokenizer/session-api-prompt-token-store.js";
import { SessionWorkspaceInit } from "@/internal/domain/manager/template/initialize-session-workspace.manager.js";
import { createSessionRepoDeps } from "@/internal/domain/manager/chat/session-repo-deps.manager.js";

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
    private readonly sessionCopyOps: SessionCopyOps;

    constructor(private readonly deps: SessionManagerDeps) {
        this.sessionCopyOps = createSessionCopyOps({ conn: deps.conn, sessions: deps.sessions });
    }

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

    async create(projectId: string, options?: {title?: string | null; autoTitle?: boolean}): Promise<Result<ChatSession, AppError>> {
        const project = await this.deps.projects.findById(projectId);
        if (project == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `project not found: ${projectId}`, kind: "project", id: projectId }));
        }
        // R17 默认标题：autoTitle 置 true 时由核心起名去重编号（SessionDefaultTitle
        // 零件按项目内现有命名取首个未占用号）；未置时按显式 title 原样落库（desktop
        // 不传 autoTitle、行为不变）。
        const projectTitles = (await this.deps.sessions.listByProject(projectId)).map((session) => session.title);
        const title = options?.autoTitle === true ? SessionDefaultTitle.next(projectTitles) : options?.title ?? null;
        // 复制 workspace 当前 agentId + modelId 落到新会话：state 优先，缺失时回落
        // registry 首项（首项固定 general（valid 文件）；general 缺失/损坏时回落退到
        // 下一个真实 agent，由 registry 的合并清单保证）。
        // 读取放在事务外：state / agentRegistry 走的是另一套表，不需要在 chat_session 事务内同步。
        const fromState = await this.deps.state.getCurrentAgentId();
        if (!fromState.ok) return Result.err(fromState.error);
        let agentId = fromState.value;
        if (agentId == null || agentId === "") {
            agentId = (await this.deps.agentRegistry.listAgentIds(projectId))[0];
        }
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
            const r = createSessionRepoDeps(tx);
            const now = Date.now();
            const session: ChatSession = {
                id: Random.uuid(),
                projectId,
                title,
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

    // nm-style: keep-public — runtime-slice 端口声明的管理器方法：run-agent-turn 发送编排两处经 Pick 窄切片建子会话，测试经接口大量消费。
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
        return ChatEntity.rename({
            id,
            rawName: title,
            field: "title",
            emptyDetail: "session title must not be empty",
            kind: "session",
            notFoundDetail: `session not found: ${id}`,
            getExisting: () => this.get(id),
            update: (sessionId, trimmed, updatedAtMs) => this.deps.sessions.updateTitle(sessionId, trimmed, updatedAtMs),
        });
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
        // 事务回调内的域失败走「抛错回滚」；到 helper 边界把**域失败**收进 Err——
        // 签名承诺 Result，调用方按 `!r.ok` 消费（RB4b 边界转码收在
        // TdbcTransaction.runForResult 内：ErrorGuards.unwrapTxDomainError 沿 cause 链解包，
        // 过驱动事务边界后 AppError 被包进 TdbcError.cause）。
        // 整树软删事务体，整批成功或整批失败：任一 id 不存在 / 已标记，或树内任一会话
        // 仍处于 starting/running，抛错整体回滚，一个会话都不标记。
        const marked = await TdbcTransaction.runForResult(this.deps.conn, async (tx) => {
            const sessions = new SqliteSessionRepository(tx);
            const alive = await sessions.countAlive(unique);
            if (alive !== unique.length) {
                // nm-throw: keep — 事务体契约是「已在事务内」，会话不存在/已标记即抛错整体回滚；事务回调通道没有 Result 形态可改
                throw new AppError("CHAT_NOT_FOUND", { detail: `session not found or already deleted: ${unique.join(",")}`, kind: "session", id: unique.join(",") });
            }
            // 整树展开（不过滤已删行）后一次计数判忙碌；命中再逐树定位第一个生成中（starting/running）的会话 id。
            const treeIds = await collectSubtreeIds(sessions, unique);
            const runStates = new SqliteSessionRunStateRepository(tx);
            if (await runStates.countActiveBySessionIds(treeIds) > 0) {
                let busyId: string | undefined;
                for (const root of unique) {
                    for (const id of await collectSubtreeIds(sessions, [root])) {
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
                // nm-throw: keep — 仍有生成中会话即抛错整体回滚（SESSION_BUSY 是调用方要透给 UI 的业务态）；事务回调通道没有 Result 形态可改
                throw new AppError("SESSION_BUSY", { detail: `session still generating: ${busyId}`, id: busyId });
            }
            await sessions.markDeleted(treeIds, Date.now());
            // 留着 settled 行会在重启水合时生成幽灵 interrupted 单元（项目 delete 同款）。
            for (const id of treeIds) await runStates.deleteBySession(id);
        });
        // 数据清理由 maintenance 的 purge-deleted 任务后台完成：事务提交成功后安排，
        // 调度器 setImmediate 脱离调用栈（同一任务、同一 after-commit 时机）；必须传
        // 根连接——事务连接在提交后失效，任务拿它跑会在驱动层报错。
        if (marked.ok) Maintenance.schedule(this.deps.conn, "purge-deleted");
        return marked;
    }

    /** nm-style: keep-public — SessionService 端口方法（runtime.sessions 跨端契约）；树复制权威在 TemplatePullService。 */
    async pullSessionTemplate(sessionId: string): Promise<Result<void, AppError>> {
        return new DefaultTemplatePullService(this.deps.conn).pullSessionTemplate(sessionId);
    }

    /** nm-style: keep-public — SessionService 端口方法（runtime.sessions 跨端契约）；树复制权威在 TemplatePullService。 */
    async pushSessionTemplate(sessionId: string): Promise<Result<void, AppError>> {
        return new DefaultTemplatePullService(this.deps.conn).pushSessionTemplate(sessionId);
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
            await SessionApiPromptTokenEntry.invalidate(createSessionKkvService(this.deps.conn), id);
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
            // fork/copy 出的是独立主会话，不继承源会话的 parent 关系。
            parentSessionId: null,
            createdAtMs: now,
            updatedAtMs: now,
            deletedAtMs: null,
            copyStatus: "copying",
            copySourceSessionId: src.id,
            copySourceSeq: boundarySeq,
        };
        // 占位事务体（**已在事务内**）：insert `copying` 占位 + 继承源会话
        // agent_config_json（v2 后 agentId 必填，源不会是 NULL）。
        const copyTransaction = this.deps.conn.transaction(async (tx) => {
            const sessions = new SqliteSessionRepository(tx);
            await sessions.insert(placeholder);
            // agent_config_json：继承源会话配置（v2 后 agentId 必填，源不会是 NULL）。
            const sourceAgentConfigJson = await sessions.getSessionAgentConfig(src.id);
            if (sourceAgentConfigJson != null) {
                await sessions.setSessionAgentConfig(placeholder.id, sourceAgentConfigJson, placeholder.createdAtMs);
            }
            return placeholder;
        });
        return Result.ok(await copyTransaction);
    }

    /** nm-style: keep-public — SessionService 端口方法（runtime.sessions 跨端契约）；异步复制状态机权威在 session-copy-machine 的 ops。 */
    resumeCopies(): Promise<Result<void, AppError>> {
        return this.sessionCopyOps.resume();
    }
}
