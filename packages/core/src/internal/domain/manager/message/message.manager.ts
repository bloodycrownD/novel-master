/**
 * 消息管理器：消息 CRUD / 分叉 / 区间隐藏 / 截断的编排宿主。
 *
 * 对外经 messageRuntimeService 门面（DefaultMessageRuntimeService）逐方法转调；
 * 内部消费方经本地结构化切片或直接注入本管理器。列表读由仓储出存储行，行解析
 * （每行一次 JSON.parse）在这里按片进行。
 *
 * @module domain/manager/message/message.manager
 */

import { Random } from "@/api/common/util/random.js";
import type { MessageContent } from "@/api/model/message/content-block.js";
import { NovelMasterChatMessage, type MessageAttachment, type StoredNovelMasterChatMessage } from "@/api/model/message/message.js";
import type { MessageExtra } from "@/api/model/message/message-extra.js";
import { messageAttachmentsSchema } from "@/api/model/message/message-attachment.schema.js";
import type { Session } from "@/api/model/session/session.js";

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { MessageUsage } from "@/api/model/message/message-usage.js";
import type { MessageQuery } from "@/api/model/message/message-query.js";
import type { MessageChanges } from "@/api/model/message/message-changes.js";

/** {@link MessageManager.complete} 的收口列：给了才写。 */
export type MessageCompleteChanges = {
    content?: MessageContent;
    usage?: MessageUsage;
    extra?: MessageExtra;
};

/**
 * Message manager with monotonic `seq` and fork support.
 */
export class MessageManager extends BaseManager {
    protected readonly row = "messageManager";

    private get messageRepository() { return this.container.get("messageRepository"); }
    private get sessionRepository() { return this.container.get("sessionRepository"); }
    private get messageCheckpointRepository() { return this.container.get("messageCheckpointRepository"); }
    private get messageDeletionChain() { return this.container.get("messageDeletionChain"); }
    private get messageForkOps() { return this.container.get("messageForkOps"); }
    private get truncateTailManager() { return this.container.get("truncateTailManager"); }
    private get modelManager() { return this.container.get("modelManager"); }

    /** 附件写侧校验：空数组归一为 undefined；非法形状返回 CHAT_INVALID_ARGUMENT（safeParse 走 Result，不抛）。 */
    private validatedAttachments(attachments: readonly MessageAttachment[] | undefined): Result<readonly MessageAttachment[] | undefined, AppError> {
        if (attachments != null && attachments.length > 0) {
            const parsed = messageAttachmentsSchema.safeParse(attachments);
            if (!parsed.success) {
                return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { detail: `invalid attachments: ${parsed.error.message}` }));
            }
            return Result.ok(parsed.data);
        }
        return Result.ok(undefined);
    }

    queryByParams(params: MessageQuery): Promise<Result<StoredNovelMasterChatMessage[], AppError>> {
        return this.messageRepository.queryByParams(params);
    }

    queryById(id: string): Promise<Result<StoredNovelMasterChatMessage | null, AppError>> {
        return this.messageRepository.queryById(id);
    }

    async append(sessionId: string, message: NovelMasterChatMessage): Promise<Result<StoredNovelMasterChatMessage, AppError>> {
        const foundSession = await this.sessionRepository.queryById(sessionId);
        if (!foundSession.ok) {
            return Result.err(foundSession.error);
        }
        if (foundSession.value == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
        }
        const attachments = this.validatedAttachments(message.attachments);
        if (!attachments.ok) {
            return Result.err(attachments.error);
        }
        const createdAtMs = Date.now();
        let vendorModelId: string | null = null;
        if (message.role === "assistant") {
            const model = await this.modelManager.queryBySession(sessionId);
            if (!model.ok) {
                return Result.err(model.error);
            }
            vendorModelId = model.value.vendorModelId;
        }
        // 序号在写事务内读 MAX(seq) 再插入：事务拿到同一连接（SQLite 单写者），读到的最大值不会被并发插队。
        // 事务内必须经回调给的实例取仓储（绑事务连接）：用事务外实例会去抢同一把锁而死锁（tdbc 驱动 mutex 语义），与 delete() 同款写法。
        const appended = await this.transactional(async (self) => {
            const maxSeq = await self.messageRepository.maxSeqBySession(sessionId);
            if (!maxSeq.ok) {
                return Result.err(maxSeq.error);
            }
            // New messages are visible by default；管理器补齐的列无条件覆盖入参里的同名字段。
            const stored = NovelMasterChatMessage.builder()
                .id(Random.uuid())
                .sessionId(sessionId)
                .seq(maxSeq.value + 1)
                .role(message.role)
                .content(message.content)
                .modelName(vendorModelId)
                .createdAtMs(createdAtMs)
                .hidden(false)
                .attachments(attachments.value)
                .usage(message.usage)
                .extra(message.extra)
                .build() as StoredNovelMasterChatMessage;
            const inserted = await self.messageRepository.insert(stored);
            if (!inserted.ok) {
                return Result.err(inserted.error);
            }
            const touched = await self.sessionRepository.updateById(sessionId, { updatedAtMs: createdAtMs });
            if (!touched.ok) {
                return Result.err(touched.error);
            }
            return Result.ok(stored);
        });
        if (!appended.ok) {
            return Result.err(appended.error);
        }
        return Result.ok(appended.value);
    }

    /**
     * 流式 assistant 插行：和 {@link append} 同款前置校验、解析与 id，
     * 事务内读 MAX(seq) 发号 + insert + touch 会话 updated_at_ms。
     */
    async begin(sessionId: string, message: NovelMasterChatMessage): Promise<Result<StoredNovelMasterChatMessage, AppError>> {
        const foundSession = await this.sessionRepository.queryById(sessionId);
        if (!foundSession.ok) {
            return Result.err(foundSession.error);
        }
        if (foundSession.value == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
        }
        const attachments = this.validatedAttachments(message.attachments);
        if (!attachments.ok) {
            return Result.err(attachments.error);
        }
        const createdAtMs = Date.now();
        let vendorModelId: string | null = null;
        if (message.role === "assistant") {
            const model = await this.modelManager.queryBySession(sessionId);
            if (!model.ok) {
                return Result.err(model.error);
            }
            vendorModelId = model.value.vendorModelId;
        }
        const inserted = await this.transactional(async (self) => {
            const maxSeq = await self.messageRepository.maxSeqBySession(sessionId);
            if (!maxSeq.ok) {
                return Result.err(maxSeq.error);
            }
            const stored = NovelMasterChatMessage.builder().id(Random.uuid()).sessionId(sessionId).seq(maxSeq.value + 1).role(message.role).content(message.content).modelName(vendorModelId).createdAtMs(createdAtMs).hidden(false)
                .attachments(attachments.value).usage(message.usage).extra(message.extra).build() as StoredNovelMasterChatMessage;
            const result = await self.messageRepository.insert(stored);
            if (!result.ok) {
                return Result.err(result.error);
            }
            const touched = await self.sessionRepository.updateById(sessionId, { updatedAtMs: createdAtMs });
            if (!touched.ok) {
                return Result.err(touched.error);
            }
            return Result.ok(stored);
        });
        if (!inserted.ok) {
            return Result.err(inserted.error);
        }
        return Result.ok(inserted.value);
    }

    /** 一步步收口：写最终内容 / 用量 / 来源，返回是否改到行；助手行同步管理员从会话算出的模型名快照。 */
    async complete(messageId: string, changes: MessageCompleteChanges): Promise<Result<boolean, AppError>> {
        const found = await this.messageRepository.queryById(messageId);
        if (!found.ok) {
            return Result.err(found.error);
        }
        const existingBefore = found.value;
        // nm-style: keep-branch — 行不存在直接返回 false；存在时收口主体较长，保持在主线外短路。
        if (existingBefore == null) {
            return Result.ok(false);
        }
        let vendorModelId: string | null = null;
        if (existingBefore.role === "assistant") {
            const foundSession = await this.sessionRepository.queryById(existingBefore.sessionId);
            if (!foundSession.ok) {
                return Result.err(foundSession.error);
            }
            if (foundSession.value != null) {
                const model = await this.modelManager.queryBySession(existingBefore.sessionId);
                if (!model.ok) {
                    return Result.err(model.error);
                }
                vendorModelId = model.value.vendorModelId;
            }
        }
        const completed = await this.transactional(async (self) => {
            const foundInTx = await self.messageRepository.queryById(messageId);
            if (!foundInTx.ok) {
                return Result.err(foundInTx.error);
            }
            const existing = foundInTx.value;
            if (existing != null) {
                const row: MessageChanges = {
                    ...(changes.content !== undefined ? { content: changes.content } : {}),
                    ...(changes.usage !== undefined ? { usage: changes.usage } : {}),
                    ...(changes.extra !== undefined ? { extra: changes.extra } : {}),
                    ...(existing.role === "assistant" ? { modelName: vendorModelId } : {}),
                };
                const updated = await self.messageRepository.updateByParams(messageId, row);
                if (!updated.ok) {
                    return Result.err(updated.error);
                }
                if (!updated.value) {
                    return Result.ok(false);
                }
                const touched = await self.sessionRepository.updateById(existing.sessionId, { updatedAtMs: Date.now() });
                if (!touched.ok) {
                    return Result.err(touched.error);
                }
                return Result.ok(true);
            }
            return Result.ok(false);
        });
        if (!completed.ok) {
            return Result.err(completed.error);
        }
        return Result.ok(completed.value);
    }

    /** 流式过程中的内容更新：直接转仓储，不失效缓存（半截内容不是改写历史）。 */
    updateByParams(id: string, changes: MessageChanges): Promise<Result<boolean, AppError>> {
        return this.messageRepository.updateByParams(id, changes);
    }

    async delete(id: string): Promise<Result<void, AppError>> {
        const foundMessage = await this.messageRepository.queryById(id);
        if (!foundMessage.ok) {
            return Result.err(foundMessage.error);
        }
        const message = foundMessage.value;
        if (message == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${id}`, kind: "message", id, messageId: id }));
        }

        const foundSession = await this.sessionRepository.queryById(message.sessionId);
        if (!foundSession.ok) {
            return Result.err(foundSession.error);
        }
        const session = foundSession.value;
        if (session == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${message.sessionId}`, kind: "session", id: message.sessionId }));
        }

        const deleted = await this.transactional(async (self) => self.messageDeletionChain.delete({ sessionId: message.sessionId, messageId: id }));
        if (!deleted.ok) {
            return deleted;
        }
        return Result.ok(undefined);
    }

    async updateContent(messageId: string, content: MessageContent): Promise<Result<StoredNovelMasterChatMessage, AppError>> {
        // 序列化与压缩编码下沉到 repository（port 签名为 MessageContent 对象）；
        // 单条 UPDATE 自身原子，没改到行即消息不存在。
        const updated = await this.messageRepository.updateByParams(messageId, { content });
        if (!updated.ok) {
            return Result.err(updated.error);
        }
        if (!updated.value) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${messageId}`, kind: "message", id: messageId, messageId }));
        }
        const updatedMessage = await this.queryById(messageId);
        if (!updatedMessage.ok) {
            return Result.err(updatedMessage.error);
        }
        if (updatedMessage.value == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${messageId}`, kind: "message", id: messageId, messageId }));
        }
        return Result.ok(updatedMessage.value);
    }

    fork(sessionId: string, upToMessageId: string): Promise<Result<Session, AppError>> {
        return this.messageForkOps.fork({ sessionId, upToMessageId });
    }

    async updateHiddenRange(sessionId: string, fromSeq: number, toSeq: number, hidden: boolean): Promise<Result<number, AppError>> {
        const foundSession = await this.sessionRepository.queryById(sessionId);
        if (!foundSession.ok) {
            return Result.err(foundSession.error);
        }
        if (foundSession.value == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
        }
        const updated = await this.messageRepository.updateHiddenBySeqRange(sessionId, { fromSeq, toSeq, hidden, prevHidden: !hidden });
        if (!updated.ok) {
            return Result.err(updated.error);
        }
        return Result.ok(updated.value);
    }

    async truncateAfter(sessionId: string, afterMessageId: string | null): Promise<Result<void, AppError>> {
        const foundSession = await this.sessionRepository.queryById(sessionId);
        if (!foundSession.ok) {
            return Result.err(foundSession.error);
        }
        if (foundSession.value == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
        }

        if (afterMessageId == null) {
            // anchor 为 null → 清空整 session。读留在写事务内：读到编号集合之后新 append 的
            // 消息会被 deleteByParams 删掉、但它的 checkpoint 不在集合里 ⇒ 孤儿 checkpoint。
            // 产出的编号就是要删的写集合，按「产出写集合的读必须留在事务内」处理。
            const cleared = await this.transactional(async (self) => {
                const listed = await self.messageRepository.queryByParams({ sessionId });
                if (!listed.ok) {
                    return Result.err(listed.error);
                }
                const ids = listed.value.map((message) => message.id);
                if (ids.length > 0) {
                    const checkpointsDeleted = await self.messageCheckpointRepository.deleteByParams({ sessionId, messageIds: ids });
                    if (!checkpointsDeleted.ok) {
                        return Result.err(checkpointsDeleted.error);
                    }
                }
                const deleted = await self.messageRepository.deleteByParams({ sessionId });
                if (!deleted.ok) {
                    return Result.err(deleted.error);
                }
                return Result.ok(undefined);
            });
            if (!cleared.ok) {
                return cleared;
            }
            return Result.ok(undefined);
        }

        const foundAnchor = await this.messageRepository.queryById(afterMessageId);
        if (!foundAnchor.ok) {
            return Result.err(foundAnchor.error);
        }
        const anchor = foundAnchor.value;
        if (anchor == null || anchor.sessionId !== sessionId) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${afterMessageId}`, kind: "message", id: afterMessageId, sessionId, messageId: afterMessageId }));
        }

        // tail 截断核心与回滚 / 批量删共用 `TruncateTailManager.truncate`：删除链、backfill
        // 游标、Composer 状态条域的清理只有一份实现（读也一并留在事务内，产出写集合）。
        // 版本行回收交删锚点链提交后的清理安排，截断本身不做。
        const truncated = await this.transactional(async (self) => {
            const truncation = await self.truncateTailManager.truncate({ sessionId, afterSeq: anchor.seq });
            if (!truncation.ok) {
                return Result.err(truncation.error);
            }
            return Result.ok(undefined);
        });
        if (!truncated.ok) {
            return truncated;
        }
        return Result.ok(undefined);
    }
}
