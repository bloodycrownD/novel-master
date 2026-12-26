/**
 * 会话管理器：会话的查询、新建、更新、删除，加全量复制。
 *
 * 事务只经 BaseManager.transactional 开，回调里从事务实例取依赖（`self.container.get` 或私有取值属性），
 * 取到的仓储绑在事务连接上，所以方法签名里不带事务参数。本类实例上只保留复制在途集合。
 * 本管理器只返回事实、不碰事件总线：新建、删除、复制占位的事件由服务层在拿到成功结果后发布。
 *
 * @module domain/manager/session/session.manager
 */

import { Session } from "@/api/model/session/session.js";
import type { SessionRef } from "@/api/model/events/event-types.js";
import type { SessionQueryParams, SessionUpdateChanges, SessionDeleteParams } from "@/internal/domain/model/session/session.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { SessionChanges } from "@/internal/domain/repository/session/port/session.port.js";
import { NumberedTitle } from "@/internal/domain/component/chat/numbered-title-calculator.js";
import { GENERAL_AGENT_ID } from "@/api/model/agent/general-agent.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { SessionApiPromptTokenEntry } from "@/internal/domain/repository/tokenizer/impl/session-api-prompt-token-store.repository.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { SessionFilesManager } from "@/internal/domain/manager/message/session-files.manager.js";

export class SessionManager extends BaseManager {
    /** 复制在途的会话 id：同一会话在途时再复制返回 SESSION_COPYING，await 窗口内的重复点击不产生第二份副本。 */
    private readonly copyingIds = new Set<string>();

    protected readonly row = "sessionManager";

    private get sessionRepository() { return this.container.get("sessionRepository"); }
    private get projectRepository() { return this.container.get("projectRepository"); }
    private get persistentStateRepository() { return this.container.get("persistentStateRepository"); }
    private get agentManager() { return this.container.get("agentManager"); }
    private get sessionKkv() { return this.container.get("sessionKkv"); }
    /** 消息仓储行（带 yieldFn 可选条目，大会话读序号时让出线程）。 */
    private get messageRepository() { return this.container.get("messageRepository"); }
    /** 目标会话目录行保证（拷贝前建会话根、搬完补 workplace 根）。 */
    private get vfsManager() { return this.container.get("vfsManager"); }
    /** 条目/版本复制 SQL 的宿主仓储。 */
    private get vfsEntryRepository() { return this.container.get("vfsEntryRepository"); }
    // nm-style: keep-public — 事务回调内必须经 self 取事务连接实例（临时准则 3.11），不内联。
    private get vfsRevisionRepository() { return this.container.get("vfsRevisionRepository"); }
    /** 复制消息后的检查点落库（按目标会话一次性插锚点）。 */
    // nm-style: keep-public — 事务回调内必须经 self 取事务连接实例（临时准则 3.11），不内联。
    private get messageCheckpointRepository() { return this.container.get("messageCheckpointRepository"); }
    /** 目标 workplace 当前文件头的记录编码（算 record_hash / payload）。 */
    // nm-style: keep-public — 事务回调内必须经 self 取事务连接实例（临时准则 3.11），不内联。
    private get sessionFilesManager() { return this.container.get("sessionFilesManager"); }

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
        const binding: { agentId: string; modelId?: string } = { agentId: currentAgentId.value ?? "", modelId: currentModelId.value || undefined };
        if (binding.agentId === "") {
            // 没配指针就是默认的 general：先看项目层，项目层没有再看全局层。
            const fromProject = await this.agentManager.queryAgentFromProject(projectId, GENERAL_AGENT_ID);
            if (!fromProject.ok) {
                return Result.err(fromProject.error);
            }
            if (fromProject.value != null) {
                binding.agentId = GENERAL_AGENT_ID;
            } else {
                const fromGlobal = await this.agentManager.queryAgentFromGlobal(GENERAL_AGENT_ID);
                if (!fromGlobal.ok) {
                    return Result.err(fromGlobal.error);
                }
                binding.agentId = fromGlobal.value != null ? GENERAL_AGENT_ID : "";
            }
        }
        if (binding.agentId !== "") {
            return this.transactional(async (self) => {
                const sessionRepository = self.container.get("sessionRepository");
                // 默认标题：传入 autoTitlePrefix（前缀由调用方按当前语言取译文）时由核心起名
                // 去重编号（NumberedTitle 按项目内现有命名取首个未占用号）；未传时按显式 title 原样落库。
                const listedSessions = await sessionRepository.queryByParams({ projectId, parentSessionId: null, deleted: false });
                if (!listedSessions.ok) {
                    return Result.err(listedSessions.error);
                }
                const titles = listedSessions.value.map((session) => session.title);
                const session = new Session(projectId, options?.autoTitlePrefix != null ? NumberedTitle.next(titles, options.autoTitlePrefix, "", "") : options?.title ?? null, null, binding);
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

    /** 子 agent 会话只落会话行（带 parentSessionId），不初始化工作区：子 agent 的工具操作由 runChildAgent 装配期直接指向父会话。 */
    async createSubSession(parentSessionId: string, projectId: string, title?: string | null): Promise<Result<Session, AppError>> {
        const foundParent = await this.sessionRepository.queryById(parentSessionId);
        if (!foundParent.ok) {
            return Result.err(foundParent.error);
        }
        const parent = foundParent.value;
        if (parent == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${parentSessionId}`, kind: "session", id: parentSessionId }));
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

    /** 改会话行上的列：给了哪个字段就改哪个。智能体或模型真换了才清掉这个会话的提示词占用缓存。 */
    async updateByParams(changes: SessionUpdateChanges): Promise<Result<Session, AppError>> {
        const { id, title, composerDraftJson, agentConfig } = changes;
        const row: SessionChanges = {};
        if (title != null) {
            row.title = title.trim();
            if (row.title.length === 0) {
                return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { detail: "session title must not be empty" }));
            }
            row.updatedAtMs = Date.now();
        }
        if (composerDraftJson !== undefined) {
            row.composerDraftJson = composerDraftJson;
        }
        if (agentConfig != null) {
            row.agentConfigJson = JSON.stringify(agentConfig);
            row.updatedAtMs = Date.now();
            await SessionApiPromptTokenEntry.invalidate(this.sessionKkv, id);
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
     * 同步复制：校验来源后在一个事务内让数据库整段搬目标会话的条目、版本与消息，最后写检查点。
     *
     * 条目 / 版本 / 消息都走仓储上的 `INSERT … SELECT` 复制语句（版本号全局重发、条目 head_version
     * 回填映射新号，消息新 id 由 SQL 生成）；事务内任一步失败整体回滚，不留会话行或残留数据。
     * 不复制 `session_kkv_entry`（新会话侧首次拼装重建）和 composer_draft_json；agent_config_json 直接复制源会话的。
     */
    async copy(id: string): Promise<Result<Session, AppError>> {
        if (this.copyingIds.has(id)) {
            return Result.err(new AppError("SESSION_COPYING", { detail: `session copy already in flight: ${id}` }));
        }
        this.copyingIds.add(id);
        try {
            const source = await this.queryById(id);
            if (!source.ok) {
                return Result.err(source.error);
            }
            const src = source.value;
            // nm-style: keep-branch — 来源不存在直接报 CHAT_NOT_FOUND，后续同步复制主体保持平铺。
            if (src == null) {
                return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${id}`, kind: "session", id }));
            }
            const listedSessions = await this.queryByParams({ projectId: src.projectId, parentSessionId: null });
            if (!listedSessions.ok) {
                return Result.err(listedSessions.error);
            }
            const titles = listedSessions.value.map((session) => session.title);
            const title = src.title == null ? null : NumberedTitle.next(titles, src.title);
            return this.transactional(async (self) => {
                const copied = new Session(src.projectId, title, null, src.agentConfig);
                const sourceWorkplace = SessionFilesManager.workplaceRoot(src.projectId, src.id);
                const targetWorkplace = SessionFilesManager.workplaceRoot(src.projectId, copied.id);
                const inserted = await self.sessionRepository.insert(copied);
                if (!inserted.ok) {
                    return Result.err(inserted.error);
                }
                const sessionRootReady = await self.vfsManager.ensureDir(VfsRoots.sessionRoot(src.projectId, copied.id));
                if (!sessionRootReady.ok) {
                    return Result.err(sessionRootReady.error);
                }
                const contentIssue = await self.vfsEntryRepository.findContentIssueByPrefix(sourceWorkplace);
                if (!contentIssue.ok) {
                    return Result.err(contentIssue.error);
                }
                if (contentIssue.value != null) {
                    if (contentIssue.value.issue === "missing_hash") {
                        return Result.err(new AppError("VFS_CONTENT_CORRUPT", { detail: `source file has no content hash: ${contentIssue.value.path}` }));
                    }
                    return Result.err(new AppError("VFS_CONTENT_BLOB_MISSING", { detail: `vfs_content_blob 缺失且无可回退明文: ${contentIssue.value.contentHash}`, path: contentIssue.value.path, contentHash: contentIssue.value.contentHash ?? undefined }));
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
                const messagesCopied = await self.messageRepository.copyBySession({ fromSessionId: src.id, toSessionId: copied.id });
                if (!messagesCopied.ok) {
                    return Result.err(messagesCopied.error);
                }
                if (messagesCopied.value > 0) {
                    const record = await self.sessionFilesManager.encodeRecord(src.projectId, copied.id);
                    if (!record.ok) {
                        return Result.err(record.error);
                    }
                    if (record.value != null) {
                        const seeded = await self.messageCheckpointRepository.insertBySession({ sessionId: copied.id, createdAtMs: Date.now(), record: record.value });
                        if (!seeded.ok) {
                            return Result.err(seeded.error);
                        }
                    }
                }
                return Result.ok(copied);
            });
        } finally {
            this.copyingIds.delete(id);
        }
    }
}
