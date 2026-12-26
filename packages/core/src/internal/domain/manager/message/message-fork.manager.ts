/**
 * 会话分叉（fork）状态机（message.service.fork 收口；原 createMessageForkOps
 * 闭包工厂补成类 MessageForkOps，依赖改取值属性）。
 *
 * 顺序钉死：目标会话行 → 目录根 → 搬条目（workplace 子树前缀替换）→ 搬版本并回填
 * head_version → 搬消息（SQL 复制、seq 保留且只带 seq <= 锚点）→ 写检查点。
 * 统一路径模型：workplace 子树前缀复制 …/sessions/{src}/workplace → …/{fork}/workplace
 * （会话 meta/ 不复制、不进 record）。
 *
 * @module domain/manager/message/message-fork
 */

import { Session } from "@/api/model/session/session.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { SessionFilesManager } from "@/internal/domain/manager/message/session-files.manager.js";
import { NumberedTitle } from "@/internal/domain/component/chat/numbered-title-calculator.js";
import { Result } from "@/api/common/errors/result.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

/** fork 状态机：校验与上界读在事务外，依赖经取值属性取。 */
export class MessageForkOps extends BaseManager {
    protected readonly row = "messageForkOps";

    private get sessionRepository() { return this.container.get("sessionRepository"); }
    private get messageRepository() { return this.container.get("messageRepository"); }
    private get messageManager() { return this.container.get("messageManager"); }
    private get vfsManager() { return this.container.get("vfsManager"); }
    private get vfsEntryRepository() { return this.container.get("vfsEntryRepository"); }
    // nm-style: keep-public — 事务回调内必须经 self 取事务连接实例（临时准则 3.11），不内联。
    private get vfsRevisionRepository() { return this.container.get("vfsRevisionRepository"); }
    // nm-style: keep-public — 事务回调内必须经 self 取事务连接实例（临时准则 3.11），不内联。
    private get messageCheckpointRepository() { return this.container.get("messageCheckpointRepository"); }
    // nm-style: keep-public — 事务回调内必须经 self 取事务连接实例（临时准则 3.11），不内联。
    private get sessionFilesManager() { return this.container.get("sessionFilesManager"); }

    /**
     * Creates a new session with source session VFS and messages up to `upToMessageId`.
     *
     * 上界读口在事务外完成；读取失败时不再继续复制（事务不开启，不留半写 fork）。
     */
    async fork(params: { readonly sessionId: string; readonly upToMessageId: string }): Promise<Result<Session, AppError>> {
        const { sessionId, upToMessageId } = params;
        const sessions = this.sessionRepository;
        const sourceResult = await sessions.queryById(sessionId);
        if (!sourceResult.ok) {
            return Result.err(sourceResult.error);
        }
        const source = sourceResult.value;
        // nm-style: keep-branch — 来源不存在直接报 CHAT_NOT_FOUND，后续 fork 主体保持平铺。
        if (source == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
        }
        const foundUpTo = await this.messageRepository.queryById(upToMessageId);
        if (!foundUpTo.ok) {
            return Result.err(foundUpTo.error);
        }
        const upTo = foundUpTo.value;
        if (upTo == null || upTo.sessionId !== sessionId) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${upToMessageId}`, kind: "message", id: upToMessageId, sessionId, messageId: upToMessageId }));
        }
        // 上界收窄读口：fork 的全部消费都落在「锚点及更早」方向，锚点之后的
        // 整条尾巴是纯浪费。旧形态是全量读 + 事务内 filter 丢弃。
        const allRead = await this.messageManager.queryByParams({ sessionId, toSeq: upTo.seq });
        if (!allRead.ok) { return Result.err(allRead.error); }
        const all = allRead.value;
        if (all.length === 0) {
            // 空集合守卫**必须在开事务之前**：上界读口在事务外，锚点之前的消息一条都
            // 没有时直接拒绝，不为一个必然回滚的动作开事务。
            return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { detail: "No messages to fork up to the given id" }));
        }
        // 标题编号走不过滤语句（含已删、含子会话）：已标记未 purge 的行在下面内存里
        // 跳过，编号不受它们影响；含子会话则让子会话的 ckpt 标题也参与去重。
        const projectSessions = await sessions.queryByParams({ projectIds: [source.projectId] });
        if (!projectSessions.ok) {
            return Result.err(projectSessions.error);
        }
        const forkBaseTitle = source.title?.trim() || "会话";
        const forkTitle = NumberedTitle.next(projectSessions.value.filter((session) => session.deletedAtMs == null && session.title != null && session.title !== "").map((session) => session.title), forkBaseTitle, "分叉");
        return this.transactional(async (self) => {
            const forked = new Session(source.projectId, forkTitle, null, source.agentConfig);
            const sourceWorkplace = SessionFilesManager.workplaceRoot(source.projectId, source.id);
            const targetWorkplace = SessionFilesManager.workplaceRoot(source.projectId, forked.id);
            // 刻意不复制 session_kkv（SPEC：fork/copy 不复制 kkv）
            // 刻意不复制 composer_draft_json（维持现状）
            // agent_config_json：继承源会话配置（与 copy 一致）；会话没有绑定智能体配置时为 NULL。
            const inserted = await self.sessionRepository.insert(forked);
            if (!inserted.ok) {
                return Result.err(inserted.error);
            }
            const sessionRootReady = await self.vfsManager.ensureDir(VfsRoots.sessionRoot(source.projectId, forked.id));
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
            // seq 原样保留（不再重排成 1..N），只按锚点上界收窄；hidden 等列照抄。
            const messagesCopied = await self.messageRepository.copyBySession({ fromSessionId: source.id, toSessionId: forked.id, toSeq: upTo.seq });
            if (!messagesCopied.ok) {
                return Result.err(messagesCopied.error);
            }
            if (messagesCopied.value > 0) {
                const record = await self.sessionFilesManager.encodeRecord(source.projectId, forked.id);
                if (!record.ok) {
                    return Result.err(record.error);
                }
                if (record.value != null) {
                    const seeded = await self.messageCheckpointRepository.insertBySession({ sessionId: forked.id, createdAtMs: Date.now(), record: record.value });
                    if (!seeded.ok) {
                        return Result.err(seeded.error);
                    }
                }
            }
            return Result.ok(forked);
        });
    }
}
