/**
 * 会话管理器：会话的增删改查、复制占位、智能体配置。
 *
 * 事务只经 Transactional.execute 开，回调里从范围容器按行名取仓储（`scope.get("sessionRepository")`），
 * 取到的仓储绑在事务连接上，所以方法签名里不带事务参数。本类没有实例字段，事务内外的实例行为一致。
 * 本管理器只返回事实、不碰事件总线：新建、删除、复制占位的事件由服务层在拿到成功结果后发布。
 *
 * @module domain/manager/session/session.manager
 */

import { Session } from "@/api/model/session/session.js";
import type { SessionRef } from "@/api/model/events/event-types.js";
import type { SessionAgentConfig } from "@/api/model/chat/session-agent-config.js";
import { sessionAgentConfigSchema } from "@/internal/domain/model/chat/session-agent-config.schema.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { Outcome, Completed, Failed } from "@/api/common/errors/outcome.js";
import { SerializationDecode } from "@/api/common/serialization/decode.js";
import { SqliteMessageRepository } from "@/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import { NumberedTitle } from "@/internal/domain/component/chat/numbered-title.js";
import { ManagerBase } from "@/internal/domain/manager/common/manager-base.manager.js";
import { Transactional } from "@/internal/infra/tdbc/transactional.js";
import { SessionApiPromptTokenEntry } from "@/internal/domain/repo/tokenizer/impl/session-api-prompt-token-store.repository.js";
import type { SessionCopyOps } from "@/internal/domain/manager/chat/session-copy-machine.manager.js";

const sessionNotFound = (id: string): AppError => new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${id}`, kind: "session", id });

export class SessionManager extends ManagerBase {

    /** 新建会话时读 workspace 当前 agentId + modelId。 */
    private get state() { return this.container.get("state"); }

    /** agentId 缺失时回落 registry 第一个 agent（general 首位，按项目合并两层；缺省仅全局层）。 */
    private get agentRegistry() { return this.container.get("agentRegistry"); }

    private get sessionKkv() { return this.container.get("sessionKkv"); }

    /** 异步复制状态机（内部行 sessionCopyOps：单飞槽一代一套）。 */
    private get sessionCopyOps(): SessionCopyOps { return this.container.get("sessionCopyOps"); }

    async listByProject(projectId: string): Promise<Result<Session[], AppError>> {
        return Result.ok(await this.container.get("sessionRepository").listByProject(projectId));
    }

    async listByParentSession(parentSessionId: string): Promise<Result<Session[], AppError>> {
        const sessionRepository = this.container.get("sessionRepository");
        return await sessionRepository.findById(parentSessionId) == null ? Result.err(sessionNotFound(parentSessionId)) : Result.ok(await sessionRepository.listByParentSession(parentSessionId));
    }

    async get(id: string): Promise<Result<Session, AppError>> {
        const session = await this.container.get("sessionRepository").findAliveById(id);
        return session != null ? Result.ok(session) : Result.err(sessionNotFound(id));
    }

    /** 新建会话：校验项目 → 读工作区当前绑定 → 事务里落会话行（带 agent config）并初始化工作区。 */
    async create(projectId: string, options?: {title?: string | null; autoTitlePrefix?: string}): Promise<Result<Session, AppError>> {
        const project = await this.container.get("projectRepository").findById(projectId);
        if (project != null) {
            const binding = await this.resolveWorkspaceBinding(projectId);
            if (!binding.ok) {
                return Result.err(binding.error);
            }
            return Outcome.toResult(await Transactional.execute(async (scope) => {
                const sessionRepository = scope.get("sessionRepository");
                // 默认标题：传入 autoTitlePrefix（前缀由调用方按当前语言取译文）时由核心起名
                // 去重编号（NumberedTitle 按项目内现有命名取首个未占用号）；未传时按显式 title 原样落库。
                const titles = (await sessionRepository.listByProject(projectId)).map((session) => session.title);
                const session = new Session(projectId, options?.autoTitlePrefix != null ? NumberedTitle.next(titles, options.autoTitlePrefix, "", "") : options?.title ?? null, null);
                await sessionRepository.insert(session, JSON.stringify(binding.value));
                await scope.get("sessionWorkspaceInit").initialize(scope, projectId, session.id, {clearCheckpoints: false});
                return new Completed(session);
            }));
        }
        return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `project not found: ${projectId}`, kind: "project", id: projectId }));
    }

    /** 新会话落库用的智能体绑定：workspace 当前的 agentId + modelId。state / agentRegistry 走另一套表，所以放在事务外读。 */
    private async resolveWorkspaceBinding(projectId: string): Promise<Result<SessionAgentConfig, AppError>> {
        const currentAgentId = await this.state.getCurrentAgentId();
        if (currentAgentId.ok) {
            const currentModelId = await this.state.getCurrentModelId();
            if (currentModelId.ok) {
                // 首项固定 general（valid 文件）；general 缺失/损坏时回落到下一个真实 agent，由 registry 的合并清单保证。
                const agentId = currentAgentId.value || (await this.agentRegistry.listAgentIds(projectId))[0];
                if (agentId) {
                    const modelId = currentModelId.value;
                    return Result.ok(modelId ? { agentId, modelId } : { agentId });
                }
                return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { descriptor: { key: "error.chat.session_create_agent_missing" } }));
            }
            return Result.err(currentModelId.error);
        }
        return Result.err(currentAgentId.error);
    }

    // nm-style: keep-public — runtime-slice 端口声明的管理器方法：run-agent-turn 发送编排两处经 Pick 窄切片建子会话，测试经接口大量消费。
    /** 子 agent 会话只落会话行（带 parentSessionId），不初始化工作区：子 agent 的工具操作由 runChildAgent 装配期直接指向父会话。 */
    async createSubSession(parentSessionId: string, projectId: string, title?: string | null): Promise<Result<Session, AppError>> {
        const parent = await this.container.get("sessionRepository").findById(parentSessionId);
        if (parent != null) {
            if (parent.projectId === projectId) {
                const session = new Session(projectId, title ?? null, parentSessionId);
                await this.container.get("sessionRepository").insert(session);
                return Result.ok(session);
            }
            return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { detail: `createSubSession: parent projectId ${parent.projectId} !== ${projectId}` }));
        }
        return Result.err(sessionNotFound(parentSessionId));
    }

    async rename(id: string, title: string): Promise<Result<Session, AppError>> {
        const trimmed = title.trim();
        if (trimmed.length !== 0) {
            const existing = await this.get(id);
            if (existing.ok) {
                const updatedAtMs = Date.now();
                const updated = await this.container.get("sessionRepository").update(id, { title: trimmed, updatedAtMs });
                return updated ? Result.ok(new Session({ ...existing.value, title: trimmed, updatedAtMs })) : Result.err(sessionNotFound(id));
            }
            return existing;
        }
        return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { detail: "session title must not be empty" }));
    }

    /**
     * 批量软删除：事务内守卫（全部在用 + 整树没有生成中的会话）通过后整树标记，
     * 数据留到手动「数据清理」才清。整批成功或整批失败：任一 id 不存在 / 已标记，
     * 或树内任一会话仍在 starting/running，整个事务回滚，一个会话都不标记。
     * 成功时返回被标记的全部会话（入参那几个加上它们下面的子会话）及其归属项目。
     */
    async delete(ids: readonly string[]): Promise<Result<SessionRef[], AppError>> {
        const unique = [...new Set(ids)];
        if (unique.length !== 0) {
            return Outcome.toResult(await Transactional.execute(async (scope) => {
                const sessionRepository = scope.get("sessionRepository");
                const sessionRunStateRepository = scope.get("sessionRunStateRepository");
                if (await sessionRepository.countAlive(unique) === unique.length) {
                    // 整树展开（不过滤已删行）：从根出发逐层取子会话。
                    const treeIds: string[] = [];
                    const queue = [...unique];
                    for (let id = queue.shift(); id != null; id = queue.shift()) {
                        treeIds.push(id);
                        queue.push(...(await sessionRepository.listAllByParentSession(id)).map((session) => session.id));
                    }
                    const busyId = (await sessionRunStateRepository.listActiveBySessionIds(treeIds))[0];
                    if (busyId == null) {
                        await sessionRepository.markDeleted(treeIds, Date.now());
                        // 留着 settled 行会在重启水合时生成幽灵 interrupted 单元（项目删除同款）。
                        await sessionRunStateRepository.deleteBySessionIds(treeIds);
                        const tree: SessionRef[] = [];
                        for (const id of treeIds) {
                            const row = await sessionRepository.findById(id);
                            if (row != null) {
                                tree.push({ sessionId: row.id, projectId: row.projectId });
                            }
                        }
                        return new Completed(tree);
                    }
                    return new Failed(new AppError("SESSION_BUSY", { detail: `session still generating: ${busyId}`, id: busyId }));
                }
                return new Failed(new AppError("CHAT_NOT_FOUND", { detail: `session not found or already deleted: ${unique.join(",")}`, kind: "session", id: unique.join(",") }));
            }));
        }
        return Result.ok([]);
    }

    async pullSessionTemplate(sessionId: string): Promise<Result<void, AppError>> {
        return this.container.get("templatePullService").pullSessionTemplate(sessionId);
    }

    /** nm-style: keep-public — SessionService 端口方法（runtime.sessions 跨端契约）；树复制权威在 TemplatePullService。 */
    async pushSessionTemplate(sessionId: string): Promise<Result<void, AppError>> {
        return this.container.get("templatePullService").pushSessionTemplate(sessionId);
    }

    async getComposerDraftJson(id: string): Promise<Result<string | null, AppError>> {
        const sessionRepository = this.container.get("sessionRepository");
        return await sessionRepository.findAliveById(id) != null ? Result.ok(await sessionRepository.getComposerDraftJson(id)) : Result.err(sessionNotFound(id));
    }

    async setComposerDraftJson(id: string, draftJson: string | null): Promise<Result<boolean, AppError>> {
        const sessionRepository = this.container.get("sessionRepository");
        return await sessionRepository.findAliveById(id) != null ? Result.ok(await sessionRepository.update(id, { composerDraftJson: draftJson })) : Result.err(sessionNotFound(id));
    }

    async getSessionAgentConfig(id: string): Promise<Result<SessionAgentConfig, AppError>> {
        // 列为 NULL 只会出现在没跑过迁移的旧库上：视为已知失败走返回值，提示运行 session-agent-config-v2。
        return (await this.get(id)).andThen((session) => session.agentConfig == null ? Result.err(new AppError("CHAT_INVALID_ARGUMENT", { detail: "session agent config missing, run migration session-agent-config-v2" })) : Result.ok(session.agentConfig));
    }

    /** 整体覆盖会话的智能体绑定：不想改就别调，要清除模型覆盖就不带 modelId。agent 或模型真的换了才清掉这个会话的提示词占用缓存。 */
    async setSessionAgentConfig(id: string, config: SessionAgentConfig): Promise<Result<SessionAgentConfig, AppError>> {
        const validated = SerializationDecode.decode(config, sessionAgentConfigSchema);
        if (!validated.ok) {
            return Result.err(validated.error);
        }
        const existing = await this.get(id);
        if (!existing.ok) {
            return Result.err(existing.error);
        }
        const updated = await this.container.get("sessionRepository").update(id, { agentConfigJson: JSON.stringify(validated.value), updatedAtMs: Date.now() });
        if (!updated) {
            return Result.err(sessionNotFound(id));
        }
        if (validated.value.agentId !== existing.value.agentConfig?.agentId || validated.value.modelId !== existing.value.agentConfig?.modelId) {
            await SessionApiPromptTokenEntry.invalidate(this.sessionKkv, id);
        }
        return Result.ok(validated.value);
    }

    /**
     * 异步复制：校验来源后落一个 `copying` 占位会话（记来源 id 与 `MAX(seq)` 边界），
     * **不复制任何数据**——界面即刻可显示占位，实际复制由 {@link resumeCopies} 后台分批完成。
     *
     * 不复制 `session_kkv_entry`（新会话侧首次拼装重建）和 composer_draft_json；agent_config_json 直接复制源会话的。
     */
    async copy(id: string): Promise<Result<Session, AppError>> {
        const source = await this.get(id);
        if (!source.ok) {
            return source;
        }
        if (source.value.copyStatus != null) {
            return Result.err(new AppError("SESSION_COPYING", { detail: `session is being copied: ${id}` }));
        }
        const src = source.value;
        const sessionRepository = this.container.get("sessionRepository");
        // 复制边界 = 来源当前 MAX(seq)：之后来源的新消息不带走（空会话为 0）。事务外读：消息仓储绑根连接。
        const boundarySeq = (await this.container.get("repos").get(SqliteMessageRepository, this.container.get("yieldFn")).nextSeq(src.id)) - 1;
        const titles = (await sessionRepository.listByProject(src.projectId)).map((session) => session.title);
        const placeholder = new Session(src.projectId, src.title == null ? null : NumberedTitle.next(titles, src.title), null, { copyStatus: "copying", copySourceSessionId: src.id, copySourceSeq: boundarySeq });
        return Outcome.toResult(await Transactional.execute(async (scope) => {
            const scopedSessionRepository = scope.get("sessionRepository");
            await scopedSessionRepository.insert(placeholder, await scopedSessionRepository.getSessionAgentConfig(src.id));
            return new Completed(placeholder);
        }));
    }

    /** nm-style: keep-public — SessionService 端口方法（runtime.sessions 跨端契约）；异步复制状态机权威在 session-copy-machine 的 ops。 */
    resumeCopies(): Promise<Result<void, AppError>> {
        return this.sessionCopyOps.resume();
    }
}
