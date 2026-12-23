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
import { MessageContentParser } from "@/internal/domain/component/message/message-content.parser.js";
import type { MessageContent } from "@/api/model/message/content-block.js";
import type { ChatMessageData, MessageAttachment } from "@/api/model/message/message.js";
import { ChatMessageClassifier } from "@/internal/domain/component/message/chat-message.classifier.js";
import type { Session } from "@/api/model/session/session.js";
import { messageAttachmentsSchema } from "@/api/model/message/message-attachment.schema.js";
import type { LongTaskHooks } from "@/api/common/cancel/abort-scope.js";
import { Completed, Failed } from "@/api/common/errors/outcome.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import { SESSION_KKV_DOMAIN_USAGE_STATS, USAGE_STATS_TOOL_USE_COUNT_KEY } from "@/api/model/session-kkv/session-kkv-domains.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { MessageUsage } from "@/internal/domain/model/message/message-usage.js";
import { SessionApiPromptTokenEntry } from "@/internal/domain/repository/tokenizer/impl/session-api-prompt-token-store.repository.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { UsageRecord } from "@/internal/domain/component/usage/usage-record-builder.js";
import { MessageRowCodec } from "@/internal/domain/component/message/message-row.codec.js";
import type { MessageChanges, MessageQuery } from "@/internal/domain/repository/message/port/message.port.js";

const log = LogFactory.create("chat.message");

/** 列表行解析分片大小：每片至多 50 行（两条消息 ≈ 一屏页），让步次数 O(行数/50)，一次让步间不累积过长。 */
const MESSAGE_ROW_PARSE_CHUNK = 50;

/** {@link MessageManager.append} 的可选列。 */
export type MessageAppendOptions = {
    provider?: string | null;
    /** 厂商模型 id（写入 `model_name` 列，统计页接续/筛选用）。 */
    modelName?: string | null;
    /** 服务商配置 id（写入 `provider_id` 列，写入时快照，供 provider×model 维度统计）。 */
    providerId?: string | null;
    /** 结构化附件；写入 `attachments_json`，不写入 `content_json`。 */
    attachments?: readonly MessageAttachment[];
    /** LLM token usage（assistant message 持久化）。 */
    usage?: MessageUsage;
};

/** {@link MessageManager.complete} 的收口列：给了才写。 */
export type MessageCompleteChanges = {
    content?: MessageContent;
    usage?: MessageUsage;
    provider?: string | null;
    providerId?: string | null;
    modelName?: string | null;
};

/**
 * Message manager with monotonic `seq` and fork support.
 */
export class MessageManager extends BaseManager {
    protected readonly row = "messageManager";

    private get messageRepository() { return this.container.get("messageRepository"); }
    private get yieldFn() { return this.container.get("yieldFn"); }
    private get sessionRepository() { return this.container.get("sessionRepository"); }
    private get usageRecordRepository() { return this.container.get("usageRecordRepository"); }
    private get messageCheckpointRepository() { return this.container.get("messageCheckpointRepository"); }
    private get messageDeletionChain() { return this.container.get("messageDeletionChain"); }
    private get messageForkOps() { return this.container.get("messageForkOps"); }
    private get truncateTailManager() { return this.container.get("truncateTailManager"); }
    private get sessionKkv() { return this.container.get("sessionKkv"); }

    /**
     * 失效该会话的 API prompt 占用（进程内热层 + session KKV 行双删）。
     *
     * 走内部行 sessionKkv（无状态、只是仓储包装），与 message-transcript-effects /
     * run-compaction 的失效口径一致。所有调用点
     * 都在 `conn.transaction` 块外，KKV 删除已 await（失败只吞 warn，不冒泡）。
     */
    private async invalidatePromptTokens(sessionId: string): Promise<void> {
        await SessionApiPromptTokenEntry.invalidate(this.sessionKkv, sessionId);
    }

    /**
     * 失效该会话的工具调用数缓存（usage_stats.toolUseCount，纯加速数据：
     * 失败只影响下次读数现算，best-effort 不冒泡）。
     *
     * 失效口径（见 session-kkv-domains 的 usage_stats 域注释）：新增含
     * tool_use 的消息 / 编辑 / 删除 / 回滚截断。可见性变化（updateHiddenRange）
     * 不失效——计数含 hidden 行，可见性变化不改计数。纯文本追加不失效（不触发无谓重算）。
     *
     * 失效写法是**哨兵空串**而非 delete：读口
     * 「现算回填」与失效存在竞态——SELECT 快照与回填 set 之间隔数百毫秒
     * 解压循环，delete 先落、陈旧 set 后写会让失效被覆盖且不自愈；哨兵让
     * 读口回填前能复核「原值是否仍等于 miss 时所见」，不等即放弃回填。
     */
    private async invalidateToolUseCount(sessionId: string): Promise<void> {
        try {
            const saved = await this.sessionKkv.set(sessionId, SESSION_KKV_DOMAIN_USAGE_STATS, USAGE_STATS_TOOL_USE_COUNT_KEY, "");
            if (!saved.ok) {
                log.warn(`工具调用数缓存失效失败（下次读数将现算）：${saved.error instanceof Error ? saved.error.message : String(saved.error)}`);
            }
        } catch (error) {
            log.warn(`工具调用数缓存失效失败（下次读数将现算）：${error instanceof Error ? error.message : String(error)}`);
        }
    }

    /**
     * 列表读：仓储出存储行，这里逐片解析。片间先同步判停再让步——判停命中返回中断、
     * 不返回半份结果。
     */
    async queryByParams(params: MessageQuery, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>> {
        const read = await this.messageRepository.queryByParams(params);
        if (!read.ok) {
            return new Failed(read.error);
        }
        const entryHit = hooks?.checkpoint?.();
        if (entryHit == null) {
            const rows = read.value;
            const messages: ChatMessageData[] = [];
            for (let start = 0; start < rows.length; start += MESSAGE_ROW_PARSE_CHUNK) {
                const end = Math.min(start + MESSAGE_ROW_PARSE_CHUNK, rows.length);
                for (let i = start; i < end; i++) {
                    const message = MessageRowCodec.fromRow(rows[i]!);
                    if (!message.ok) {
                        return new Failed(message.error);
                    }
                    messages.push(message.value);
                }
                if (end < rows.length) {
                    const hit = hooks?.checkpoint?.();
                    if (hit != null) {
                        return hit;
                    }
                    await this.yieldFn?.();
                }
            }
            return new Completed(messages);
        }
        return entryHit;
    }

    queryById(id: string): Promise<Result<ChatMessageData | null, AppError>> {
        return this.messageRepository.queryById(id);
    }

    async append(sessionId: string, role: string, content: MessageContent, options?: MessageAppendOptions): Promise<Result<ChatMessageData, AppError>> {
        const foundSession = await this.sessionRepository.queryById(sessionId);
        if (!foundSession.ok) {
            return Result.err(foundSession.error);
        }
        const session = foundSession.value;
        if (session == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
        }
        // 异步复制的占位（含 failed 的半成品）不可写入：生成入口在 core 层被挡住。
        if (session.copyStatus != null) {
            return Result.err(new AppError("SESSION_COPYING", { detail: `session is being copied: ${sessionId}` }));
        }
        const parsedContent = MessageContentParser.parseValue(content);
        if (!parsedContent.ok) {
            return Result.err(parsedContent.error);
        }
        const normalizedContent = parsedContent.value;
        const attachments = options?.attachments == null || options.attachments.length === 0 ? undefined : messageAttachmentsSchema.parse(options.attachments);
        const maxSeq = await this.messageRepository.maxSeqBySession(sessionId);
        if (!maxSeq.ok) {
            return Result.err(maxSeq.error);
        }
        const seq = maxSeq.value + 1;
        const createdAtMs = Date.now();
        // New messages are visible by default
        const message: ChatMessageData = {
            id: Random.uuid(),
            sessionId,
            seq,
            role,
            content: normalizedContent,
            provider: options?.provider ?? null,
            modelName: options?.modelName ?? null,
            providerId: options?.providerId ?? null,
            createdAtMs,
            hidden: false,
            ...(attachments != null ? { attachments } : {}),
            ...(options?.usage != null ? { usage: options.usage } : {}),
        };
        // 记账点（唯一）：带 token 真值的 assistant 消息与账本行同事务落库——
        // chat_message 九列照写不停写（上下文占用 chip 与 session_run_state 依赖
        // 它，那是「会话内容属性」，随会话删），usage_record 另起一行作「账本」
        // （永续，删除链不碰），统计读口改打账本后数字不再随删除归零。
        // 无 token 真值（prompt/completion 皆空）与无 usage 的消息不写账本。
        // 两条分支都在事务内触碰会话 updated_at_ms（会话活动时间 = 列表相对时间
        // 与回退规则的依据；只更新消息所属行，子会话的消息不冒泡到父会话）。
        // 事务内必须经回调给的实例取仓储（绑事务连接）：在事务持有连接互斥锁期间
        // 用事务外实例会去抢同一把锁而死锁（tdbc 驱动 mutex 语义），与 delete() 同款写法。
        const usageRecord = UsageRecord.buildFromMessage(message);
        const appended = await this.transactional(async (self) => {
            const inserted = await self.messageRepository.insert(message);
            if (!inserted.ok) {
                return Result.err(inserted.error);
            }
            if (usageRecord != null) {
                const recorded = await self.usageRecordRepository.insert(usageRecord);
                if (!recorded.ok) {
                    return Result.err(recorded.error);
                }
            }
            const touched = await self.sessionRepository.updateById(message.sessionId, { updatedAtMs: message.createdAtMs });
            if (!touched.ok) {
                return Result.err(touched.error);
            }
            return Result.ok(undefined);
        });
        if (!appended.ok) { return Result.err(appended.error); }
        // 消息「增」不再失效 API 占用（统计优先口径）：
        // 纯追加由读口的「基线 + anchorSeq 之后追加消息的增量估算」覆盖（metric
        // 同款），失效反而会让 run 起步的压缩评估与 chip 首帧跌回估算档（评估
        // 已 preferEstimate 廉价即回，真正多付的是 UI 刷新路径的后台精确计数）。
        // 删除/改写/隐藏类路径（delete/updateContent/updateHiddenRange/
        // truncateAfter）的失效保留——增量表达不了内容消失。
        // 工具调用数缓存：仅含 tool_use 块的追加失效（run 的工具步在此失效、
        // 纯文本追加不动缓存——避免 run 内每步无谓重算）。
        const hasToolUse = ChatMessageClassifier.from(message).toolUseCount() > 0;
        if (role === "assistant" && hasToolUse) {
            await this.invalidateToolUseCount(sessionId);
        }
        return Result.ok(ChatMessageClassifier.from(message));
    }

    /**
     * 流式 assistant 插行：和 {@link append} 同款前置校验、解析、发号与 id，
     * 事务内只 insert + touch 会话 updated_at_ms（usage 账本等 complete 收口时写）。
     */
    async begin(sessionId: string, role: string, content: MessageContent, options?: MessageAppendOptions): Promise<Result<ChatMessageData, AppError>> {
        const foundSession = await this.sessionRepository.queryById(sessionId);
        if (!foundSession.ok) {
            return Result.err(foundSession.error);
        }
        const session = foundSession.value;
        if (session == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
        }
        if (session.copyStatus != null) {
            return Result.err(new AppError("SESSION_COPYING", { detail: `session is being copied: ${sessionId}` }));
        }
        const parsedContent = MessageContentParser.parseValue(content);
        if (!parsedContent.ok) {
            return Result.err(parsedContent.error);
        }
        const attachments = options?.attachments == null || options.attachments.length === 0 ? undefined : messageAttachmentsSchema.parse(options.attachments);
        const maxSeq = await this.messageRepository.maxSeqBySession(sessionId);
        if (!maxSeq.ok) {
            return Result.err(maxSeq.error);
        }
        const createdAtMs = Date.now();
        const message: ChatMessageData = {
            id: Random.uuid(),
            sessionId,
            seq: maxSeq.value + 1,
            role,
            content: parsedContent.value,
            provider: options?.provider ?? null,
            modelName: options?.modelName ?? null,
            providerId: options?.providerId ?? null,
            createdAtMs,
            hidden: false,
            ...(attachments != null ? { attachments } : {}),
            ...(options?.usage != null ? { usage: options.usage } : {}),
        };
        const inserted = await this.transactional(async (self) => {
            const result = await self.messageRepository.insert(message);
            if (!result.ok) {
                return Result.err(result.error);
            }
            const touched = await self.sessionRepository.updateById(message.sessionId, { updatedAtMs: message.createdAtMs });
            if (!touched.ok) {
                return Result.err(touched.error);
            }
            return Result.ok(undefined);
        });
        if (!inserted.ok) {
            return Result.err(inserted.error);
        }
        return Result.ok(ChatMessageClassifier.from(message));
    }

    /** 一步步收口：写最终内容 / 用量 / 来源，按 usage 真值补账本，返回是否改到行。 */
    async complete(messageId: string, changes: MessageCompleteChanges): Promise<Result<boolean, AppError>> {
        let invalidatedSessionId: string | null = null;
        let shouldInvalidateToolUseCount = false;
        const completed = await this.transactional(async (self) => {
            const found = await self.messageRepository.queryById(messageId);
            if (!found.ok) {
                return Result.err(found.error);
            }
            const existing = found.value;
            if (existing != null) {
                const row: MessageChanges = {
                    ...(changes.content !== undefined ? { content: changes.content } : {}),
                    ...(changes.usage !== undefined ? { usage: changes.usage } : {}),
                    ...(changes.provider !== undefined ? { provider: changes.provider } : {}),
                    ...(changes.providerId !== undefined ? { providerId: changes.providerId } : {}),
                    ...(changes.modelName !== undefined ? { modelName: changes.modelName } : {}),
                };
                const updated = await self.messageRepository.updateByParams(messageId, row);
                if (!updated.ok) {
                    return Result.err(updated.error);
                }
                if (!updated.value) {
                    return Result.ok(false);
                }
                const merged: ChatMessageData = {
                    ...existing,
                    ...(changes.content !== undefined ? { content: changes.content } : {}),
                    ...(changes.provider !== undefined ? { provider: changes.provider } : {}),
                    ...(changes.providerId !== undefined ? { providerId: changes.providerId } : {}),
                    ...(changes.modelName !== undefined ? { modelName: changes.modelName } : {}),
                    ...(changes.usage !== undefined ? { usage: changes.usage } : {}),
                };
                const usageRecord = changes.usage !== undefined ? UsageRecord.buildFromMessage(merged) : null;
                if (usageRecord != null) {
                    const recorded = await self.usageRecordRepository.insert(usageRecord);
                    if (!recorded.ok) {
                        return Result.err(recorded.error);
                    }
                }
                const touched = await self.sessionRepository.updateById(existing.sessionId, { updatedAtMs: Date.now() });
                if (!touched.ok) {
                    return Result.err(touched.error);
                }
                invalidatedSessionId = existing.sessionId;
                shouldInvalidateToolUseCount = existing.role === "assistant" && ChatMessageClassifier.from(merged).toolUseCount() > 0;
                return Result.ok(true);
            }
            return Result.ok(false);
        });
        if (!completed.ok) {
            return Result.err(completed.error);
        }
        if (completed.value && invalidatedSessionId != null && shouldInvalidateToolUseCount) {
            await this.invalidateToolUseCount(invalidatedSessionId);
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
        if (!deleted.ok) { return deleted; }
        await this.invalidatePromptTokens(message.sessionId);
        await this.invalidateToolUseCount(message.sessionId);
        return Result.ok(undefined);
    }

    async updateContent(messageId: string, content: MessageContent): Promise<Result<ChatMessageData, AppError>> {
        const parsedContent = MessageContentParser.parseValue(content);
        if (!parsedContent.ok) {
            return Result.err(parsedContent.error);
        }
        // 序列化与压缩编码下沉到 repository（port 签名为 MessageContent 对象）；
        // 单条 UPDATE 自身原子，没改到行即消息不存在。
        const updated = await this.messageRepository.updateByParams(messageId, { content: parsedContent.value });
        if (!updated.ok) {
            return Result.err(updated.error);
        }
        if (!updated.value) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${messageId}`, kind: "message", id: messageId, messageId }));
        }
        const updatedMessage = await this.queryById(messageId);
        if (!updatedMessage.ok) { return Result.err(updatedMessage.error); }
        if (updatedMessage.value == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${messageId}`, kind: "message", id: messageId, messageId }));
        }
        await this.invalidatePromptTokens(updatedMessage.value.sessionId);
        await this.invalidateToolUseCount(updatedMessage.value.sessionId);
        return Result.ok(updatedMessage.value);
    }


    fork(sessionId: string, upToMessageId: string, hooks?: LongTaskHooks): Promise<Outcome<Session>> {
        return this.messageForkOps.fork({ sessionId, upToMessageId, hooks });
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
        if (updated.value > 0) {
            await this.invalidatePromptTokens(sessionId);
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
            // 这里只要编号不解析正文，所以直取存储行。
            const cleared = await this.transactional(async (self) => {
                const listed = await self.messageRepository.queryByParams({ sessionId });
                if (!listed.ok) {
                    return Result.err(listed.error);
                }
                const ids = listed.value.map((row) => String(row.id));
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
            if (!cleared.ok) { return cleared; }
            await this.invalidatePromptTokens(sessionId);
            await this.invalidateToolUseCount(sessionId);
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
        if (!truncated.ok) { return truncated; }
        await this.invalidatePromptTokens(sessionId);
        await this.invalidateToolUseCount(sessionId);
        return Result.ok(undefined);
    }
}
