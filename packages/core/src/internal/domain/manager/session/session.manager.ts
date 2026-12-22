/**
 * 会话管理器：会话的查询、新建、更新、删除，加全量复制的占位。
 *
 * 事务只经 BaseManager.transactional 开，回调里从事务实例的容器按行名取仓储（`self.container.get("sessionRepository")`），
 * 取到的仓储绑在事务连接上，所以方法签名里不带事务参数。本类没有实例字段，事务内外的实例行为一致。
 * 本管理器只返回事实、不碰事件总线：新建、删除、复制占位的事件由服务层在拿到成功结果后发布。
 *
 * @module domain/manager/session/session.manager
 */

import { Session } from "@/api/model/session/session.js";
import type { SessionRef } from "@/api/model/events/event-types.js";
import type { SessionQueryParams, SessionUpdateChanges, SessionDeleteParams } from "@/internal/domain/model/session/session.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { SerializationDecode } from "@/api/common/serialization/serialization-decode.js";
import { sessionAgentConfigSchema } from "@/internal/domain/model/chat/session-agent-config.schema.js";
import type { SessionChanges } from "@/internal/domain/repository/session/port/session.port.js";
import { NumberedTitle } from "@/internal/domain/component/chat/numbered-title-calculator.js";
import { GENERAL_AGENT_ID } from "@/api/model/agent/general-agent.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { SqliteMessageRepository } from "@/internal/domain/repository/chat/impl/sqlite-message.repository.js";
import { SessionApiPromptTokenEntry } from "@/internal/domain/repository/tokenizer/impl/session-api-prompt-token-store.repository.js";

const sessionNotFound = (id: string): AppError => new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${id}`, kind: "session", id });

export class SessionManager extends BaseManager {
    protected readonly row = "sessionManager";

    private get sessionRepository() { return this.container.get("sessionRepository"); }
    private get projectRepository() { return this.container.get("projectRepository"); }
    private get persistentStateRepository() { return this.container.get("persistentStateRepository"); }
    private get agentManager() { return this.container.get("agentManager"); }
    private get sessionKkv() { return this.container.get("sessionKkv"); }
    /** 消息仓储没有自己的行，经仓储管理器取；带上让路函数，大会话读序号时让出线程。 */
    private get messageRepository() { return this.container.get("repositoryManager").get(SqliteMessageRepository, this.container.get("yieldFn")); }

    async queryByParams(params: SessionQueryParams): Promise<Result<Session[], AppError>> {
        return this.sessionRepository.queryByParams({ ...params, deleted: false });
    }

    async queryById(id: string): Promise<Result<Session | null, AppError>> {
        return this.sessionRepository.queryById(id, { deleted: false });
    }

    /**
     * 新建会话：校验项目 → 读工作区当前绑定 → 事务里落会话行（带 agent config）并初始化工作区。
     * 工作区没选智能体时默认 general（有效文件）；general 缺失 / 损坏时回落到按 id 排序的第一个有效 agent。
     */
    async create(projectId: string, options?: { title?: string | null; autoTitlePrefix?: string }): Promise<Result<Session, AppError>> {
        const foundProject = await this.projectRepository.queryById(projectId);
        if (!foundProject.ok) {
            return Result.err(foundProject.error);
        }
        if (foundProject.value == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `project not found: ${projectId}`, kind: "project", id: projectId }));
        }
        // 新会话落库用的智能体绑定：workspace 当前的 agentId + modelId。state / agentManager 走另一套表，所以放在事务外读。
        const currentAgentId = await this.persistentStateRepository.getCurrentAgentId();
        if (!currentAgentId.ok) {
            return Result.err(currentAgentId.error);
        }
        const currentModelId = await this.persistentStateRepository.getCurrentModelId();
        if (!currentModelId.ok) {
            return Result.err(currentModelId.error);
        }
        let agentId = currentAgentId.value;
        if (!agentId) {
            const merged = await this.agentManager.queryMergedByProjectId(projectId);
            if (!merged.ok) {
                return Result.err(merged.error);
            }
            agentId = (merged.value.find((agent) => agent.valid && agent.id === GENERAL_AGENT_ID) ?? merged.value.find((agent) => agent.valid))?.id;
        }
        if (agentId) {
            const binding = currentModelId.value ? { agentId, modelId: currentModelId.value } : { agentId };
            return this.transactional(async (self) => {
                const sessionRepository = self.container.get("sessionRepository");
                // 默认标题：传入 autoTitlePrefix（前缀由调用方按当前语言取译文）时由核心起名
                // 去重编号（NumberedTitle 按项目内现有命名取首个未占用号）；未传时按显式 title 原样落库。
                const listedSessions = await sessionRepository.queryByParams({ projectId, parentSessionId: null, deleted: false });
                if (!listedSessions.ok) {
                    return Result.err(listedSessions.error);
                }
                const titles = listedSessions.value.map((session) => session.title);
                const session = new Session(projectId, options?.autoTitlePrefix != null ? NumberedTitle.next(titles, options.autoTitlePrefix, "", "") : options?.title ?? null, null);
                const inserted = await sessionRepository.insert(session, JSON.stringify(binding));
                if (!inserted.ok) {
                    return Result.err(inserted.error);
                }
                const initialized = await self.container.get("templateManager").pull(projectId, session.id, { clearCheckpoints: false });
                if (!initialized.ok) {
                    return Result.err(initialized.error);
                }
                return Result.ok(session);
            });
        }
        return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { descriptor: { key: "error.chat.session_create_agent_missing" } }));
    }

    /** 子 agent 会话只落会话行（带 parentSessionId），不初始化工作区：子 agent 的工具操作由 runChildAgent 装配期直接指向父会话。 */
    async createSubSession(parentSessionId: string, projectId: string, title?: string | null): Promise<Result<Session, AppError>> {
        const foundParent = await this.sessionRepository.queryById(parentSessionId);
        if (!foundParent.ok) {
            return Result.err(foundParent.error);
        }
        const parent = foundParent.value;
        if (parent == null) {
            return Result.err(sessionNotFound(parentSessionId));
        }
        if (parent.projectId !== projectId) {
            return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { detail: `createSubSession: parent projectId ${parent.projectId} !== ${projectId}` }));
        }
        const session = new Session(projectId, title ?? null, parentSessionId);
        const inserted = await this.sessionRepository.insert(session);
        if (!inserted.ok) {
            return Result.err(inserted.error);
        }
        return Result.ok(session);
    }

    /** 改会话行上的列：标题、输入框草稿、智能体绑定，给了哪个改哪个。智能体或模型真的换了才清掉这个会话的提示词占用缓存。 */
    async updateByParams(changes: SessionUpdateChanges): Promise<Result<Session, AppError>> {
        const { id, title, composerDraftJson, agentConfig } = changes;
        const existing = await this.queryById(id);
        if (!existing.ok) {
            return Result.err(existing.error);
        }
        if (existing.value == null) {
            return Result.err(sessionNotFound(id));
        }
        const row: { -readonly [K in keyof SessionChanges]: SessionChanges[K] } = title != null || agentConfig != null ? { updatedAtMs: Date.now() } : {};
        if (title != null) {
            row.title = title.trim();
            if (row.title.length === 0) {
                return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { detail: "session title must not be empty" }));
            }
        }
        if (composerDraftJson !== undefined) {
            row.composerDraftJson = composerDraftJson;
        }
        let bindingChanged = false;
        if (agentConfig != null) {
            const validated = SerializationDecode.decode(agentConfig, sessionAgentConfigSchema);
            if (!validated.ok) {
                return Result.err(validated.error);
            }
            row.agentConfigJson = JSON.stringify(validated.value);
            bindingChanged = validated.value.agentId !== existing.value.agentConfig?.agentId || validated.value.modelId !== existing.value.agentConfig?.modelId;
        }
        const updated = await this.sessionRepository.updateById(id, row, { deleted: false });
        if (!updated.ok) {
            return Result.err(updated.error);
        }
        if (!updated.value) {
            return Result.err(sessionNotFound(id));
        }
        if (bindingChanged) {
            await SessionApiPromptTokenEntry.invalidate(this.sessionKkv, id);
        }
        const after = await this.queryById(id);
        if (!after.ok) {
            return Result.err(after.error);
        }
        if (after.value == null) {
            return Result.err(sessionNotFound(id));
        }
        return Result.ok(after.value);
    }

    /**
     * 批量软删除：事务内守卫（全部在用 + 整树没有生成中的会话）通过后整树标记，
     * 数据留到手动「数据清理」才清。整批成功或整批失败：任一 id 不存在 / 已标记，
     * 或树内任一会话仍在 starting/running，整个事务回滚，一个会话都不标记。
     * 成功时返回被标记的全部会话（入参那几个加上它们下面的子会话）及其归属项目。
     */
    async deleteByParams(params: SessionDeleteParams): Promise<Result<SessionRef[], AppError>> {
        const unique = [...new Set(params.ids)];
        if (unique.length !== 0) {
            return this.transactional(async (self) => {
                const sessionRepository = self.container.get("sessionRepository");
                const sessionRunStateRepository = self.container.get("sessionRunStateRepository");
                const aliveCount = await sessionRepository.count({ ids: unique, deleted: false });
                if (!aliveCount.ok) {
                    return Result.err(aliveCount.error);
                }
                if (aliveCount.value !== unique.length) {
                    return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found or already deleted: ${unique.join(",")}`, kind: "session", id: unique.join(",") }));
                }
                // 整树展开（不过滤已删行）：从根出发逐层取子会话。
                const treeIds: string[] = [];
                const queue = [...unique];
                for (let id = queue.shift(); id != null; id = queue.shift()) {
                    treeIds.push(id);
                    const children = await sessionRepository.queryByParams({ parentSessionId: id });
                    if (!children.ok) {
                        return Result.err(children.error);
                    }
                    queue.push(...children.value.map((session) => session.id));
                }
                const activeIds = await sessionRunStateRepository.listActiveBySessionIds(treeIds);
                if (!activeIds.ok) {
                    return Result.err(activeIds.error);
                }
                const busyId = activeIds.value[0];
                if (busyId == null) {
                    const marked = await sessionRepository.updateByIds(treeIds, { deletedAtMs: Date.now() }, { deleted: false });
                    if (!marked.ok) {
                        return Result.err(marked.error);
                    }
                    // 留着 settled 行会在重启水合时生成幽灵 interrupted 单元（项目删除同款）。
                    const statesRemoved = await sessionRunStateRepository.deleteBySessionIds(treeIds);
                    if (!statesRemoved.ok) {
                        return Result.err(statesRemoved.error);
                    }
                    const tree: SessionRef[] = [];
                    for (const id of treeIds) {
                        const row = await sessionRepository.queryById(id);
                        if (!row.ok) {
                            return Result.err(row.error);
                        }
                        if (row.value != null) {
                            tree.push({ sessionId: row.value.id, projectId: row.value.projectId });
                        }
                    }
                    return Result.ok(tree);
                }
                    return Result.err(new AppError("SESSION_BUSY", { detail: `session still generating: ${busyId}`, id: busyId }));
            });
        }
        return Result.ok([]);
    }

    /**
     * 异步复制：校验来源后落一个 `copying` 占位会话（记来源 id 与 `MAX(seq)` 边界），
     * **不复制任何数据**——界面即刻可显示占位，实际复制由复制状态机后台分批完成。
     *
     * 不复制 `session_kkv_entry`（新会话侧首次拼装重建）和 composer_draft_json；agent_config_json 直接复制源会话的。
     */
    async copy(id: string): Promise<Result<Session, AppError>> {
        const source = await this.queryById(id);
        if (!source.ok) {
            return Result.err(source.error);
        }
        if (source.value == null) {
            return Result.err(sessionNotFound(id));
        }
        const src = source.value;
        if (src.copyStatus == null) {
            // 复制边界 = 来源当前 MAX(seq)：之后来源的新消息不带走（空会话为 0）。
            const nextSeq = await this.messageRepository.nextSeq(src.id);
            if (!nextSeq.ok) {
                return Result.err(nextSeq.error);
            }
            const listedSessions = await this.queryByParams({ projectId: src.projectId, parentSessionId: null });
            if (!listedSessions.ok) {
                return Result.err(listedSessions.error);
            }
            const titles = listedSessions.value.map((session) => session.title);
            const placeholder = new Session(src.projectId, src.title == null ? null : NumberedTitle.next(titles, src.title), null, { copyStatus: "copying", copySourceSessionId: src.id, copySourceSeq: nextSeq.value - 1 });
            return this.transactional(async (self) => {
                const scopedSessionRepository = self.container.get("sessionRepository");
                const sourceRow = await scopedSessionRepository.queryById(src.id);
                if (!sourceRow.ok) {
                    return Result.err(sourceRow.error);
                }
                const inserted = await scopedSessionRepository.insert(placeholder, sourceRow.value?.agentConfig == null ? null : JSON.stringify(sourceRow.value.agentConfig));
                if (!inserted.ok) {
                    return Result.err(inserted.error);
                }
                return Result.ok(placeholder);
            });
        }
            return Result.err(new AppError("SESSION_COPYING", { detail: `session is being copied: ${id}` }));
    }
}
