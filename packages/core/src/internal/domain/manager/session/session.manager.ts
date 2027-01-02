/**
 * 会话管理器：会话的查询、新建、更新、删除、分叉。
 *
 * 事务只经 BaseManager.transactional 开，回调里从事务实例取依赖（`self.container.get` 或私有取值属性），
 * 取到的仓储绑在事务连接上，所以方法签名里不带事务参数。
 * 本管理器只返回事实、不碰事件总线：新建、删除的事件由服务层在拿到成功结果后发布。
 *
 * @module domain/manager/session/session.manager
 */

import { Session } from "@/api/model/session/session.js";
import type { SessionView } from "@/api/model/session/session.js";
import type { SessionRef } from "@/api/model/events/event-types.js";
import type { SessionQueryParams, SessionUpdateChanges, SessionDeleteParams } from "@/internal/domain/model/session/session.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { SessionChanges } from "@/internal/domain/repository/session/port/session.port.js";
import { NumberedTitle } from "@/internal/domain/component/chat/numbered-title-calculator.js";
import { GENERAL_AGENT_ID } from "@/api/model/agent/general-agent.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

export class SessionManager extends BaseManager {
    protected readonly row = "sessionManager";

    private get sessionRepository() { return this.container.get("sessionRepository"); }
    private get sessionRunRepository() { return this.container.get("sessionRunRepository"); }
    private get projectRepository() { return this.container.get("projectRepository"); }
    private get persistentStateRepository() { return this.container.get("persistentStateRepository"); }
    private get agentManager() { return this.container.get("agentManager"); }
    private get messageRepository() { return this.container.get("messageRepository"); }
    private get vfsManager() { return this.container.get("vfsManager"); }
    private get vfsEntryRepository() { return this.container.get("vfsEntryRepository"); }
    // nm-style: keep-public — 事务回调内必须经 self 取事务连接实例（临时准则 3.11），不内联。
    private get vfsRevisionRepository() { return this.container.get("vfsRevisionRepository"); }

    async queryByParams(params: SessionQueryParams): Promise<Result<SessionView[], AppError>> {
        const listedSessions = await this.sessionRepository.queryByParams({ ...params, deleted: false });
        if (!listedSessions.ok) {
            return Result.err(listedSessions.error);
        }
        const running = this.sessionRunRepository.queryStatusByIds(listedSessions.value.map((session) => session.id));
        return Result.ok(listedSessions.value.map((session, index) => ({ ...session, running: running[index] })));
    }

    async queryById(id: string): Promise<Result<SessionView | null, AppError>> {
        const found = await this.sessionRepository.queryById(id, { deleted: false });
        if (!found.ok) {
            return Result.err(found.error);
        }
        if (found.value == null) {
            return Result.ok(null);
        }
        return Result.ok({ ...found.value, running: this.sessionRunRepository.queryStatusByIds([id])[0] });
    }

    /**
     * 新建会话：校验项目 → 读工作区当前绑定 → 事务里落会话行（带 agentId / 兜底 modelId）并初始化工作区。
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
        // 新会话落库用的智能体绑定：workspace 当前的 agentId + 兜底 modelId。state / agentManager 走另一套表，所以放在事务外读。
        const currentAgentId = await this.persistentStateRepository.getCurrentAgentId();
        if (!currentAgentId.ok) {
            return Result.err(currentAgentId.error);
        }
        const currentModelId = await this.persistentStateRepository.getCurrentModelId();
        if (!currentModelId.ok) {
            return Result.err(currentModelId.error);
        }
        const modelId = currentModelId.value || null;
        let agentId = currentAgentId.value ?? "";
        if (agentId === "") {
            // 没配指针就是默认的 general：先看项目层，项目层没有再看全局层。
            const fromProject = await this.agentManager.queryAgentFromProject(projectId, GENERAL_AGENT_ID);
            if (!fromProject.ok) {
                return Result.err(fromProject.error);
            }
            if (fromProject.value != null) {
                agentId = GENERAL_AGENT_ID;
            } else {
                const fromGlobal = await this.agentManager.queryAgentFromGlobal(GENERAL_AGENT_ID);
                if (!fromGlobal.ok) {
                    return Result.err(fromGlobal.error);
                }
                agentId = fromGlobal.value != null ? GENERAL_AGENT_ID : "";
            }
        }
        if (agentId !== "") {
            return this.transactional(async (self) => {
                const sessionRepository = self.container.get("sessionRepository");
                // 默认标题：传入 autoTitlePrefix（前缀由调用方按当前语言取译文）时由核心起名
                // 去重编号（NumberedTitle 按项目内现有命名取首个未占用号）；未传时按显式 title 原样落库。
                const listedSessions = await sessionRepository.queryByParams({ projectId, parentSessionId: null, deleted: false });
                if (!listedSessions.ok) {
                    return Result.err(listedSessions.error);
                }
                const titles = listedSessions.value.map((session) => session.title);
                const session = new Session(projectId, options?.autoTitlePrefix != null ? NumberedTitle.next(titles, options.autoTitlePrefix, "", "") : options?.title ?? null, null, agentId, modelId);
                const inserted = await sessionRepository.insert(session);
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

    /** 子 agent 会话只落会话行（带 parentSessionId），不初始化工作区：子 agent 的工具操作在提示词组装时按 parentSessionId 直接指向父会话。 */
    async createSubSession(parentSessionId: string, projectId: string, title?: string | null): Promise<Result<Session, AppError>> {
        const foundParent = await this.sessionRepository.queryById(parentSessionId);
        const foundParentSession = foundParent.ensure((parentSession) => parentSession != null, new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${parentSessionId}`, kind: "session", id: parentSessionId }));
        if (!foundParentSession.ok) {
            return Result.err(foundParentSession.error);
        }
        const parent = foundParentSession.value;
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

    /** 改会话行上的列：给了哪个字段就改哪个。 */
    async updateByParams(changes: SessionUpdateChanges): Promise<Result<Session, AppError>> {
        const { id, title, agentId, modelId } = changes;
        const row: SessionChanges = {};
        if (title != null) {
            row.title = title.trim();
            if (row.title.length === 0) {
                return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { detail: "session title must not be empty" }));
            }
            row.updatedAtMs = Date.now();
        }
        if (agentId !== undefined) {
            row.agentId = agentId;
            row.updatedAtMs = Date.now();
        }
        if (modelId !== undefined) {
            row.modelId = modelId;
            row.updatedAtMs = Date.now();
        }
        const updated = await this.sessionRepository.updateById(id, row, { deleted: false });
        if (!updated.ok) {
            return Result.err(updated.error);
        }
        if (!updated.value) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${id}`, kind: "session", id }));
        }
        const after = await this.queryById(id);
        if (!after.ok) {
            return Result.err(after.error);
        }
        if (after.value == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${id}`, kind: "session", id }));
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
                const aliveSessions = await sessionRepository.queryByParams({ ids: treeIds, deleted: false });
                if (!aliveSessions.ok) {
                    return Result.err(aliveSessions.error);
                }
                const busyIndex = self.sessionRunRepository.queryStatusByIds(aliveSessions.value.map((session) => session.id)).indexOf(true);
                if (busyIndex < 0) {
                    const marked = await sessionRepository.updateByIds(treeIds, { deletedAtMs: Date.now() }, { deleted: false });
                    if (!marked.ok) {
                        return Result.err(marked.error);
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
                    return Result.err(new AppError("SESSION_BUSY", { detail: `session still generating: ${aliveSessions.value[busyIndex].id}`, id: aliveSessions.value[busyIndex].id }));
            });
        }
        return Result.ok([]);
    }
    /**
     * 分叉：新建一个会话，带上源会话到锚点消息为止的目录条目、文件版本、消息与检查点。
     * 标题按「原标题_分叉_N」编号；不复制 session_kkv 与未发送草稿；智能体与兜底模型继承源会话。
     */
    async fork(sessionId: string, upToMessageId: string): Promise<Result<Session, AppError>> {
        const foundSource = await this.sessionRepository.queryById(sessionId);
        if (!foundSource.ok) {
            return Result.err(foundSource.error);
        }
        if (foundSource.value == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
        }
        const foundAnchor = await this.messageRepository.queryById(upToMessageId);
        if (!foundAnchor.ok) {
            return Result.err(foundAnchor.error);
        }
        if (foundAnchor.value == null || foundAnchor.value.sessionId !== sessionId) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${upToMessageId}`, kind: "message", id: upToMessageId, sessionId, messageId: upToMessageId }));
        }
        const source = foundSource.value;
        const anchor = foundAnchor.value;
        const listedSessions = await this.sessionRepository.queryByParams({ projectId: source.projectId, deleted: false });
        if (!listedSessions.ok) {
            return Result.err(listedSessions.error);
        }
        const titles = listedSessions.value.map((session) => session.title);
        const forkTitle = NumberedTitle.next(titles, source.title?.trim() || "会话", "fork");
        return this.transactional(async (self) => {
            const forked = new Session(source.projectId, forkTitle, null, source.agentId, source.modelId);
            const sourceWorkplace = VfsRoots.sessionWorkplace(source.projectId, source.id);
            const targetWorkplace = VfsRoots.sessionWorkplace(source.projectId, forked.id);
            const inserted = await self.sessionRepository.insert(forked);
            if (!inserted.ok) {
                return Result.err(inserted.error);
            }
            const sessionRootReady = await self.vfsManager.ensureDir(VfsRoots.sessionRoot(source.projectId, forked.id));
            if (!sessionRootReady.ok) {
                return Result.err(sessionRootReady.error);
            }
            const entriesCopied = await self.vfsEntryRepository.copyByPrefix({ fromPrefix: sourceWorkplace, toPrefix: targetWorkplace });
            if (!entriesCopied.ok) {
                return Result.err(entriesCopied.error);
            }
            const workplaceReady = await self.vfsManager.ensureDir(targetWorkplace);
            if (!workplaceReady.ok) {
                return Result.err(workplaceReady.error);
            }
            const revisionsCopied = await self.vfsRevisionRepository.copyByPrefix({ fromPrefix: sourceWorkplace, toPrefix: targetWorkplace });
            if (!revisionsCopied.ok) {
                return Result.err(revisionsCopied.error);
            }
            // 序号原样保留，只带到锚点为止；快照截断点随消息行一起复制（版本行沿用原值），
            // 分叉后两个会话各自回滚互不影响。
            const messagesCopied = await self.messageRepository.copyBySession({ fromSessionId: source.id, toSessionId: forked.id, toSeq: anchor.seq });
            if (!messagesCopied.ok) {
                return Result.err(messagesCopied.error);
            }
            return Result.ok(forked);
        });
    }
}
