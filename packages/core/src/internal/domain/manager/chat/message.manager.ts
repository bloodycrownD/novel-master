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

import { Random } from "@/api/common/random.js";
import { MessageContentParse } from "@/internal/domain/component/chat/content/parse-message-content.js";
import type { MessageContent } from "@/api/model/chat/content-block.js";
import type { ChatMessageData, ChatMessageHeader, MessageAttachment } from "@/api/model/chat/message.js";
import { ChatMessage } from "@/internal/domain/component/chat/message/chat-message.js";
import type { ChatSession } from "@/api/model/chat/session.js";
import { messageAttachmentsSchema } from "@/api/model/chat/message-attachment.schema.js";
import type { LongTaskHooks } from "@/api/model/abort/abort-scope.js";
import { Outcome } from "@/api/common/errors/outcome.js";
import { Maintenance } from "@/internal/infra/task-scheduler/maintenance-registry.js";
import { SESSION_KKV_DOMAIN_BACKFILL_CURSOR, SESSION_KKV_DOMAIN_USAGE_STATS, USAGE_STATS_TOOL_USE_COUNT_KEY } from "@/api/model/session-kkv/session-kkv-domains.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { CoreInternal } from "@/api/registry/core-internal.js";
import type { MessageUsage } from "@/internal/domain/model/chat/message-usage.js";
import { SessionApiPromptTokenEntry } from "@/internal/domain/repo/tokenizer/session-api-prompt-token-store.js";
import { SqliteMessageRepository } from "@/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import { SqliteSessionRepository } from "@/internal/domain/repo/chat/impl/sqlite-session.repository.js";
import { SqliteUsageRecordRepository } from "@/internal/domain/repo/usage/impl/sqlite-usage-record.repository.js";
import { SqliteSessionKkvRepository } from "@/internal/domain/repo/session-kkv/impl/sqlite-session-kkv.repository.js";
import { SqliteMessageCheckpointRepository } from "@/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import { LogFactory } from "@/api/common/log/logger.js";
import { UsageRecord } from "@/internal/domain/component/usage/build-usage-record.js";

const log = LogFactory.create("chat.message");

/** {@link DefaultMessageManager.append} 的可选列。 */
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
export class DefaultMessageManager {
    private get repos() { return CoreInternal.get("repos"); }

    private get sessionKkv() { return CoreInternal.get("sessionKkv"); }

    /** fork 状态机（内部行 messageForkOps，无状态）。 */
    private get messageForkOps() { return CoreInternal.get("messageForkOps"); }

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
            await this.sessionKkv.set(sessionId, SESSION_KKV_DOMAIN_USAGE_STATS, USAGE_STATS_TOOL_USE_COUNT_KEY, "");
        } catch (error) {
            log.warn(`工具调用数缓存失效失败（下次读数将现算）：${error instanceof Error ? error.message : String(error)}`);
        }
    }

    listBySession(sessionId: string, options?: { includeHidden?: boolean }, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>> {
        return this.repos.get(SqliteMessageRepository, CoreInternal.get("yieldFn")).listBySession(sessionId, options, hooks);
    }

    listMessageHeadersBySession(sessionId: string): Promise<ChatMessageHeader[]> {
        return this.repos.get(SqliteMessageRepository, CoreInternal.get("yieldFn")).listMessageHeadersBySession(sessionId);
    }

    listBySessionFromSeq(sessionId: string, fromSeq: number, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>> {
        return this.repos.get(SqliteMessageRepository, CoreInternal.get("yieldFn")).listBySessionFromSeq(sessionId, fromSeq, hooks);
    }

    listBySessionTail(sessionId: string, options: { limit: number }, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>> {
        return this.repos.get(SqliteMessageRepository, CoreInternal.get("yieldFn")).listBySessionTail(sessionId, options.limit, hooks);
    }

    listBySessionTailOfRole(sessionId: string, options: { role: string; limit: number }, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>> {
        return this.repos.get(SqliteMessageRepository, CoreInternal.get("yieldFn")).listBySessionTailOfRole(sessionId, options.role, options.limit, hooks);
    }

    listBySessionPage(sessionId: string, options: { limit: number; beforeSeq?: number }, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>> {
        return this.repos.get(SqliteMessageRepository, CoreInternal.get("yieldFn")).listBySessionPage(sessionId, options.limit, options.beforeSeq, hooks);
    }

    async get(id: string): Promise<Result<ChatMessageData, AppError>> {
        const message = await this.repos.get(SqliteMessageRepository, CoreInternal.get("yieldFn")).findById(id);
        if (message == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${id}`, kind: "message", id, messageId: id }));
        }
        return Result.ok(message);
    }

    async append(sessionId: string, role: string, content: MessageContent, options?: MessageAppendOptions): Promise<Result<ChatMessageData, AppError>> {
        const session = await this.repos.get(SqliteSessionRepository).findById(sessionId);
        if (session == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
        }
        // 异步复制的占位（含 failed 的半成品）不可写入：生成入口在 core 层被挡住。
        if (session.copyStatus != null) {
            return Result.err(new AppError("SESSION_COPYING", { detail: `session is being copied: ${sessionId}` }));
        }
        const parsedContent = MessageContentParse.parseValue(content);
        if (!parsedContent.ok) {
            return Result.err(parsedContent.error);
        }
        const normalizedContent = parsedContent.value;
        const attachments = options?.attachments == null || options.attachments.length === 0 ? undefined : messageAttachmentsSchema.parse(options.attachments);
        const seq = await this.repos.get(SqliteMessageRepository, CoreInternal.get("yieldFn")).nextSeq(sessionId);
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
        // 成败收口（回调内已知失败写 failed Outcome 整体回滚并原样交还，基础设施失败包
        // INFRA_UNEXPECTED_ERROR）在 execute 内，Result 契约经 Outcome.toResult 收口。
        const appended = Outcome.toResult(await this.repos.execute(async (tx) => {
            const messageRows = tx.get(SqliteMessageRepository);
            const sessions = tx.get(SqliteSessionRepository);
            if (usageRecord == null) {
                await messageRows.insert(message);
                await sessions.touchUpdatedAt(message.sessionId, message.createdAtMs);
            } else {
                await messageRows.insert(message);
                await tx.get(SqliteUsageRecordRepository).insert(usageRecord);
                await sessions.touchUpdatedAt(message.sessionId, message.createdAtMs);
            }
            return { kind: "completed", value: undefined };
        }));
        if (!appended.ok) return Result.err(appended.error);
        // 消息「增」不再失效 API 占用（统计优先口径）：
        // 纯追加由读口的「基线 + anchorSeq 之后追加消息的增量估算」覆盖（metric
        // 同款），失效反而会让 run 起步的压缩评估与 chip 首帧跌回估算档（评估
        // 已 preferEstimate 廉价即回，真正多付的是 UI 刷新路径的后台精确计数）。
        // 删除/改写/隐藏类路径（delete/updateContent/hideRange/
        // showRange/truncateAfter）的失效保留——增量表达不了内容消失。
        // 工具调用数缓存：仅含 tool_use 块的追加失效（run 的工具步在此失效、
        // 纯文本追加不动缓存——避免 run 内每步无谓重算）。
        const hasToolUse = ChatMessage.from(message).toolUseCount() > 0;
        if (role === "assistant" && hasToolUse) {
            await this.invalidateToolUseCount(sessionId);
        }
        return Result.ok(ChatMessage.from(message));
    }

    async delete(id: string): Promise<Result<void, AppError>> {
        const message = await this.repos.get(SqliteMessageRepository, CoreInternal.get("yieldFn")).findById(id);
        if (message == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${id}`, kind: "message", id, messageId: id }));
        }

        const session = await this.repos.get(SqliteSessionRepository).findById(message.sessionId);
        if (session == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${message.sessionId}`, kind: "session", id: message.sessionId }));
        }

        const deleted = Outcome.toResult(await this.repos.execute(async (tx) => {
            await CoreInternal.get("messageDeletionChain").deleteInTransaction(tx, { sessionId: message.sessionId, messageId: id });
            return { kind: "completed", value: undefined };
        }));
        if (!deleted.ok) return deleted;
        // 提交后安排清理（§3.5 安排点②）：被删锚点释放的版本行交 version-cleanup
        // 现算回收，孤儿 record 交 checkpoint-record-gc。
        Maintenance.schedule("version-cleanup", "checkpoint-record-gc");
        await this.invalidatePromptTokens(message.sessionId);
        await this.invalidateToolUseCount(message.sessionId);
        return Result.ok(undefined);
    }

    async updateContent(messageId: string, content: MessageContent): Promise<Result<ChatMessageData, AppError>> {
        const parsedContent = MessageContentParse.parseValue(content);
        if (!parsedContent.ok) {
            return Result.err(parsedContent.error);
        }
        // 正文替换收进事务（行缺失即回滚、不留半写状态）。序列化与压缩编码都
        // 下沉到 repository（port 签名为 MessageContent 对象）。
        // 回调内已知失败写 failed Outcome：execute 对非 completed 分支整体回滚并原样交还。
        const updateTx = Outcome.toResult(await this.repos.execute(async (tx) => {
            const messages = tx.get(SqliteMessageRepository);
            const existing = await messages.findById(messageId);
            if (existing == null) {
                return { kind: "failed", error: new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${messageId}`, kind: "message", id: messageId, messageId }) };
            }
            const updated = await messages.updateContent(messageId, parsedContent.value);
            if (!updated) {
                return { kind: "failed", error: new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${messageId}`, kind: "message", id: messageId, messageId }) };
            }
            return { kind: "completed", value: undefined };
        }));
        if (!updateTx.ok) return Result.err(updateTx.error);
        const message = await this.get(messageId);
        if (!message.ok) return message;
        await this.invalidatePromptTokens(message.value.sessionId);
        await this.invalidateToolUseCount(message.value.sessionId);
        return Result.ok(message.value);
    }

    /** nm-style: keep-public — 门面转调方法（runtime.messages 跨端契约）；fork 状态机权威在 message-fork.manager。 */
    fork(sessionId: string, upToMessageId: string, hooks?: LongTaskHooks): Promise<Outcome<ChatSession>> {
        return this.messageForkOps.fork({ sessionId, upToMessageId, hooks });
    }

    async hideRange(sessionId: string, fromSeq: number, toSeq: number): Promise<Result<number, AppError>> {
        // Verify session exists
        const session = await this.repos.get(SqliteSessionRepository).findById(sessionId);
        if (session == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
        }
        const count = await this.repos.get(SqliteMessageRepository, CoreInternal.get("yieldFn")).updateHiddenRange(sessionId, fromSeq, toSeq, true);
        if (count > 0) {
            await this.invalidatePromptTokens(sessionId);
        }
        return Result.ok(count);
    }

    async showRange(sessionId: string, fromSeq: number, toSeq: number): Promise<Result<number, AppError>> {
        // Verify session exists
        const session = await this.repos.get(SqliteSessionRepository).findById(sessionId);
        if (session == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
        }
        const count = await this.repos.get(SqliteMessageRepository, CoreInternal.get("yieldFn")).updateHiddenRange(sessionId, fromSeq, toSeq, false);
        if (count > 0) {
            await this.invalidatePromptTokens(sessionId);
        }
        return Result.ok(count);
    }

    /** nm-style: keep-public — 门面转调方法，chat-agent-session 经本地结构化切片单点调用；实现无法脱离接口内联。 */
    async truncateAfter(sessionId: string, afterMessageId: string | null): Promise<Result<void, AppError>> {
        const session = await this.repos.get(SqliteSessionRepository).findById(sessionId);
        if (session == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
        }

        if (afterMessageId == null) {
            // anchor 为 null → 清空整 session：窄投影读口（1 列 id）替掉 21 列全量
            // 读，且读移进写事务——旧形态读在事务外，读到 id 集合之后新 append 的
            // 消息会被 deleteBySession 删掉、但它的 checkpoint 不在 ids 里 ⇒ 孤儿
            // checkpoint。产出的 ids 就是要删的写集合，按「产出写集合的读必须留在
            // 事务内」处理。
            const cleared = Outcome.toResult(await this.repos.execute(async (tx) => {
                const messageRows = tx.get(SqliteMessageRepository);
                const ids = await messageRows.listIdsBySession(sessionId);
                if (ids.length > 0) {
                    // 发生删除即清 backfill 游标（清空重聊场景 seq 全量复用，防线同 delete）。
                    await tx.get(SqliteSessionKkvRepository).clearDomain(sessionId, SESSION_KKV_DOMAIN_BACKFILL_CURSOR);
                    await tx.get(SqliteMessageCheckpointRepository).deleteCheckpointsForMessages(sessionId, ids);
                }
                await messageRows.deleteBySession(sessionId);
                return { kind: "completed", value: undefined };
            }));
            if (!cleared.ok) return cleared;
            // 清空整 session 也删了全部锚点：提交后安排清理（安排点②）。
            Maintenance.schedule("version-cleanup", "checkpoint-record-gc");
            await this.invalidatePromptTokens(sessionId);
            await this.invalidateToolUseCount(sessionId);
            return Result.ok(undefined);
        }

        const anchor = await this.repos.get(SqliteMessageRepository, CoreInternal.get("yieldFn")).findById(afterMessageId);
        if (anchor == null || anchor.sessionId !== sessionId) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${afterMessageId}`, kind: "message", id: afterMessageId, sessionId, messageId: afterMessageId }));
        }

        // tail 截断核心与回滚 / 批量删共用 `TruncateTail.truncate`：删除链、backfill
        // 游标、Composer 状态条域的清理只有一份实现（读也一并留在事务内，产出写集合）。
        // 版本行回收交删锚点链提交后的清理安排，截断本身不做。
        const truncated = Outcome.toResult(await this.repos.execute(async (tx) => {
            await CoreInternal.get("truncateTail").truncate({ messageRepo: tx.get(SqliteMessageRepository), checkpointRepo: tx.get(SqliteMessageCheckpointRepository), sessionKkv: tx.get(SqliteSessionKkvRepository) }, { sessionId, afterSeq: anchor.seq });
            return { kind: "completed", value: undefined };
        }));
        if (!truncated.ok) return truncated;
        // tail 截断删了锚点行：提交后安排清理（安排点②）。
        Maintenance.schedule("version-cleanup", "checkpoint-record-gc");
        await this.invalidatePromptTokens(sessionId);
        await this.invalidateToolUseCount(sessionId);
        return Result.ok(undefined);
    }
}
