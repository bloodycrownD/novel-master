/**
 * 消息管理器：MessageService 实现的沉没宿主（消息 CRUD / 分叉 / 区间隐藏 / 截断）。
 *
 * 自 api/service/chat/impl/message.service 整体下沉（core-api-internal 阶段二裁定五）：
 * 方法体原样搬家只换宿主；应用侧经 api 门面 DefaultMessageService 转调本类，
 * 内部消费方（chat-agent-session / subagent-tool / run-compaction 等本地结构化切片）
 * 直接注入本管理器。
 *
 * @module domain/manager/chat/message.manager
 */

import { Random } from "@/api/common/util/random.js";
import { MessageContentParser } from "@/internal/domain/component/chat/content/message-content.parser.js";
import type { MessageContent } from "@/api/model/chat/content-block.js";
import type { ChatMessageData, ChatMessageHeader, MessageAttachment } from "@/api/model/chat/message.js";
import { ChatMessageClassifier } from "@/internal/domain/component/chat/message/chat-message.classifier.js";
import type { Session } from "@/api/model/session/session.js";
import { messageAttachmentsSchema } from "@/api/model/chat/message-attachment.schema.js";
import type { LongTaskHooks } from "@/api/common/cancel/abort-scope.js";
import { Outcome } from "@/api/common/errors/outcome.js";
import { SESSION_KKV_DOMAIN_USAGE_STATS, USAGE_STATS_TOOL_USE_COUNT_KEY } from "@/api/model/session-kkv/session-kkv-domains.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { MessageUsage } from "@/internal/domain/model/chat/message-usage.js";
import { SessionApiPromptTokenEntry } from "@/internal/domain/repository/tokenizer/impl/session-api-prompt-token-store.repository.js";
import { SqliteMessageRepository } from "@/internal/domain/repository/chat/impl/sqlite-message.repository.js";
import { SessionRepository } from "@/internal/domain/repository/session/impl/session.repository.js";
import { SqliteUsageRecordRepository } from "@/internal/domain/repository/usage/impl/sqlite-usage-record.repository.js";
import { SqliteMessageCheckpointRepository } from "@/internal/domain/repository/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { UsageRecord } from "@/internal/domain/component/usage/usage-record-builder.js";

const log = LogFactory.create("chat.message");

/** {@link MessageManager.append} 的可选列。 */
export type MessageAppendOptions = {
    provider?: string | null;
    /** 厂商模型 id（写入 `model_name` 列，统计页接续/筛选用）。 */
    modelName?: string | null;
    /** 服务商配置 id（写入 `provider_id` 列，写入时快照，供 provider×model 维度统计）。 */
    providerId?: string | null;
    raw?: Record<string, unknown> | null;
    /** 结构化附件；写入 `attachments_json`，不写入 `content_json`。 */
    attachments?: readonly MessageAttachment[];
    /** LLM token usage（assistant message 持久化）。 */
    usage?: MessageUsage;
};

/**
 * Message manager with monotonic `seq` and fork support.
 */
export class MessageManager extends BaseManager {
    protected readonly row = "messageManager";

    private get repos() { return this.container.get("repositoryManager"); }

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
   * tool_use 的消息 / 编辑 / 删除 / 回滚截断。可见性变化（hideRange/showRange）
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

    listBySession(sessionId: string, options?: { includeHidden?: boolean }, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>> {
        return this.repos.get(SqliteMessageRepository, this.container.get("yieldFn")).listBySession(sessionId, options, hooks);
    }

    listMessageHeadersBySession(sessionId: string): Promise<Result<ChatMessageHeader[], AppError>> {
        return this.repos.get(SqliteMessageRepository, this.container.get("yieldFn")).listMessageHeadersBySession(sessionId);
    }

    listBySessionFromSeq(sessionId: string, fromSeq: number, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>> {
        return this.repos.get(SqliteMessageRepository, this.container.get("yieldFn")).listBySessionFromSeq(sessionId, fromSeq, hooks);
    }

    listBySessionTail(sessionId: string, options: { limit: number }, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>> {
        return this.repos.get(SqliteMessageRepository, this.container.get("yieldFn")).listBySessionTail(sessionId, options.limit, hooks);
    }

    listBySessionTailOfRole(sessionId: string, options: { role: string; limit: number }, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>> {
        return this.repos.get(SqliteMessageRepository, this.container.get("yieldFn")).listBySessionTailOfRole(sessionId, options.role, options.limit, hooks);
    }

    listBySessionPage(sessionId: string, options: { limit: number; beforeSeq?: number }, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>> {
        return this.repos.get(SqliteMessageRepository, this.container.get("yieldFn")).listBySessionPage(sessionId, options.limit, options.beforeSeq, hooks);
    }

    async get(id: string): Promise<Result<ChatMessageData, AppError>> {
        const found = await this.repos.get(SqliteMessageRepository, this.container.get("yieldFn")).findById(id);
        if (!found.ok) {
            return Result.err(found.error);
        }
        if (found.value == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${id}`, kind: "message", id, messageId: id }));
        }
        return Result.ok(found.value);
    }

    async append(sessionId: string, role: string, content: MessageContent, options?: MessageAppendOptions): Promise<Result<ChatMessageData, AppError>> {
        const foundSession = await this.repos.get(SessionRepository).queryById(sessionId);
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
        const nextSeq = await this.repos.get(SqliteMessageRepository, this.container.get("yieldFn")).nextSeq(sessionId);
        if (!nextSeq.ok) {
            return Result.err(nextSeq.error);
        }
        const seq = nextSeq.value;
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
            raw: options?.raw ?? null,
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
        // 事务内必须用回调给的 tx 取件（tx.get）：this.repos.get 在事务持有
        // 连接互斥锁期间会死锁（tdbc 驱动 mutex 语义），与 delete() 的多表同事务写法一致。
        const usageRecord = UsageRecord.buildFromMessage(message);
        const appended = await this.transactional(async (self) => {
            const messageRows = self.container.get("repositoryManager").get(SqliteMessageRepository);
            const sessions = self.container.get("repositoryManager").get(SessionRepository);
            const inserted = await messageRows.insert(message);
            if (!inserted.ok) {
                return Result.err(inserted.error);
            }
            if (usageRecord != null) {
                const recorded = await self.container.get("repositoryManager").get(SqliteUsageRecordRepository).insert(usageRecord);
                if (!recorded.ok) {
                    return Result.err(recorded.error);
                }
            }
            const touched = await sessions.updateById(message.sessionId, { updatedAtMs: message.createdAtMs });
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
        // 删除/改写/隐藏类路径（delete/updateContent/hideRange/
        // showRange/truncateAfter）的失效保留——增量表达不了内容消失。
        // 工具调用数缓存：仅含 tool_use 块的追加失效（run 的工具步在此失效、
        // 纯文本追加不动缓存——避免 run 内每步无谓重算）。
        const hasToolUse = ChatMessageClassifier.from(message).toolUseCount() > 0;
        if (role === "assistant" && hasToolUse) {
            await this.invalidateToolUseCount(sessionId);
        }
        return Result.ok(ChatMessageClassifier.from(message));
    }

    async delete(id: string): Promise<Result<void, AppError>> {
        const foundMessage = await this.repos.get(SqliteMessageRepository, this.container.get("yieldFn")).findById(id);
        if (!foundMessage.ok) {
            return Result.err(foundMessage.error);
        }
        const message = foundMessage.value;
        if (message == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${id}`, kind: "message", id, messageId: id }));
        }

        const foundSession = await this.repos.get(SessionRepository).queryById(message.sessionId);
        if (!foundSession.ok) {
            return Result.err(foundSession.error);
        }
        const session = foundSession.value;
        if (session == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${message.sessionId}`, kind: "session", id: message.sessionId }));
        }

        const deleted = await this.transactional(async (self) => {
            return self.container.get("messageDeletionChain").delete({ sessionId: message.sessionId, messageId: id });
        });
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
        // 正文替换收进事务（行缺失即回滚、不留半写状态）。序列化与压缩编码都
        // 下沉到 repository（port 签名为 MessageContent 对象）。
        const updateTx = await this.transactional(async (self) => {
            const messages = self.container.get("repositoryManager").get(SqliteMessageRepository);
            const existing = await messages.findById(messageId);
            if (!existing.ok) {
                return Result.err(existing.error);
            }
            if (existing.value == null) {
                return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${messageId}`, kind: "message", id: messageId, messageId }));
            }
            const updated = await messages.updateContent(messageId, parsedContent.value);
            if (!updated.ok) {
                return Result.err(updated.error);
            }
            if (!updated.value) {
                return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${messageId}`, kind: "message", id: messageId, messageId }));
            }
            return Result.ok(undefined);
        });
        if (!updateTx.ok) { return Result.err(updateTx.error); }
        const message = await this.get(messageId);
        if (!message.ok) { return message; }
        await this.invalidatePromptTokens(message.value.sessionId);
        await this.invalidateToolUseCount(message.value.sessionId);
        return Result.ok(message.value);
    }

    /** nm-style: keep-public — 门面转调方法（runtime.messageRuntimeService 跨端契约）；fork 状态机权威在 message-fork.manager。 */
    fork(sessionId: string, upToMessageId: string, hooks?: LongTaskHooks): Promise<Outcome<Session>> {
        return this.container.get("messageForkOps").fork({ sessionId, upToMessageId, hooks });
    }

    async hideRange(sessionId: string, fromSeq: number, toSeq: number): Promise<Result<number, AppError>> {
        // Verify session exists
        const foundSession = await this.repos.get(SessionRepository).queryById(sessionId);
        if (!foundSession.ok) {
            return Result.err(foundSession.error);
        }
        const session = foundSession.value;
        if (session == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
        }
        const hidden = await this.repos.get(SqliteMessageRepository, this.container.get("yieldFn")).updateHiddenRange(sessionId, fromSeq, toSeq, true);
        if (!hidden.ok) {
            return Result.err(hidden.error);
        }
        const count = hidden.value;
        if (count > 0) {
            await this.invalidatePromptTokens(sessionId);
        }
        return Result.ok(count);
    }

    async showRange(sessionId: string, fromSeq: number, toSeq: number): Promise<Result<number, AppError>> {
        // Verify session exists
        const foundSession = await this.repos.get(SessionRepository).queryById(sessionId);
        if (!foundSession.ok) {
            return Result.err(foundSession.error);
        }
        const session = foundSession.value;
        if (session == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
        }
        const hidden = await this.repos.get(SqliteMessageRepository, this.container.get("yieldFn")).updateHiddenRange(sessionId, fromSeq, toSeq, false);
        if (!hidden.ok) {
            return Result.err(hidden.error);
        }
        const count = hidden.value;
        if (count > 0) {
            await this.invalidatePromptTokens(sessionId);
        }
        return Result.ok(count);
    }

    /** nm-style: keep-public — 门面转调方法，chat-agent-session 经本地结构化切片单点调用；实现无法脱离接口内联。 */
    async truncateAfter(sessionId: string, afterMessageId: string | null): Promise<Result<void, AppError>> {
        const foundSession = await this.repos.get(SessionRepository).queryById(sessionId);
        if (!foundSession.ok) {
            return Result.err(foundSession.error);
        }
        const session = foundSession.value;
        if (session == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
        }

        if (afterMessageId == null) {
            // anchor 为 null → 清空整 session：窄投影读口（1 列 id）替掉 21 列全量
            // 读，且读移进写事务——旧形态读在事务外，读到 id 集合之后新 append 的
            // 消息会被 deleteBySession 删掉、但它的 checkpoint 不在 ids 里 ⇒ 孤儿
            // checkpoint。产出的 ids 就是要删的写集合，按「产出写集合的读必须留在
            // 事务内」处理。
            const cleared = await this.transactional(async (self) => {
                const messageRows = self.container.get("repositoryManager").get(SqliteMessageRepository);
                const listedIds = await messageRows.listIdsBySession(sessionId);
                if (!listedIds.ok) {
                    return Result.err(listedIds.error);
                }
                const ids = listedIds.value;
                if (ids.length > 0) {
                    const checkpointsDeleted = await self.container.get("repositoryManager").get(SqliteMessageCheckpointRepository).deleteCheckpointsForMessages(sessionId, ids);
                    if (!checkpointsDeleted.ok) {
                        return Result.err(checkpointsDeleted.error);
                    }
                }
                const deleted = await messageRows.deleteBySession(sessionId);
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

        const foundAnchor = await this.repos.get(SqliteMessageRepository, this.container.get("yieldFn")).findById(afterMessageId);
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
            const truncation = await self.container.get("truncateTailManager").truncate({ sessionId, afterSeq: anchor.seq });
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
