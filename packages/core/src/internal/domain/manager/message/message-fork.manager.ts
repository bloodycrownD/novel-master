/**
 * 会话分叉：从目标会话到锚点消息为止，复制会话行、目录条目、文件版本、消息与检查点。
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
import { CheckpointPayload } from "@/internal/domain/component/message/checkpoint-payload-codec.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { NumberedTitle } from "@/internal/domain/component/chat/numbered-title-calculator.js";
import { Result } from "@/api/common/errors/result.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

export class MessageForkManager extends BaseManager {
    protected readonly row = "messageForkManager";

    private get sessionRepository() { return this.container.get("sessionRepository"); }
    private get messageRepository() { return this.container.get("messageRepository"); }
    private get vfsManager() { return this.container.get("vfsManager"); }
    private get vfsEntryRepository() { return this.container.get("vfsEntryRepository"); }
    // nm-style: keep-public — 事务回调内必须经 self 取事务连接实例（临时准则 3.11），不内联。
    private get vfsRevisionRepository() { return this.container.get("vfsRevisionRepository"); }
    // nm-style: keep-public — 事务回调内必须经 self 取事务连接实例（临时准则 3.11），不内联。
    private get checkpointRecordRepository() { return this.container.get("checkpointRecordRepository"); }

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
        const listedSessions = await this.sessionRepository.queryByParams({ projectId: source.projectId });
        if (!listedSessions.ok) {
            return Result.err(listedSessions.error);
        }
        const titles = listedSessions.value.map((session) => session.title);
        const forkTitle = NumberedTitle.next(titles, source.title?.trim() || "会话", "分叉");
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
            const revisionMap = await self.vfsRevisionRepository.copyByPrefix({ fromPrefix: sourceWorkplace, toPrefix: targetWorkplace });
            if (!revisionMap.ok) {
                return Result.err(revisionMap.error);
            }
            // 序号原样保留，只带到锚点为止。
            const messagesCopied = await self.messageRepository.copyBySession({ fromSessionId: source.id, toSessionId: forked.id, toSeq: anchor.seq });
            if (!messagesCopied.ok) {
                return Result.err(messagesCopied.error);
            }
            // 检查点记录里写的是来源的版本号，副本的版本号已重新发过：取出记录、换版本号重新编码，再把副本消息行的指针换成新哈希。
            const checkpointSources = await self.checkpointRecordRepository.queryCopySources(source.id);
            if (!checkpointSources.ok) {
                return Result.err(checkpointSources.error);
            }
            const checkpointRecords = checkpointSources.value.map((source) => ({ oldHash: source.recordHash, record: CheckpointPayload.encode(CheckpointPayload.decode(source.payload).map((entry) => ({ version: revisionMap.value.get(entry.version) ?? entry.version, path: entry.path }))) }));
            const recordsWritten = await self.checkpointRecordRepository.insertCopyRecords(checkpointRecords);
            if (!recordsWritten.ok) {
                return Result.err(recordsWritten.error);
            }
            const checkpointsCopied = await self.checkpointRecordRepository.copyBySession({ fromSessionId: source.id, toSessionId: forked.id, toSeq: anchor.seq });
            if (!checkpointsCopied.ok) {
                return Result.err(checkpointsCopied.error);
            }
            return Result.ok(forked);
        });
    }
}
