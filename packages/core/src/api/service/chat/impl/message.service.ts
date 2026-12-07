/**
 * Default message service.
 *
 * @module service/chat/impl/message.service
 */

import { Random } from "@/internal/common/random.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { MessageContentParse } from "@/internal/domain/component/chat/content/parse-message-content.js";
import type { MessageContent } from "@/internal/domain/model/chat/content-block.js";
import type { ChatMessageData, ChatMessageHeader } from "@/internal/domain/model/chat/message.js";
import { ChatMessage } from "@/internal/domain/component/chat/message/chat-message.js";
import type { ChatSession } from "@/internal/domain/model/chat/session.js";
import { messageAttachmentsSchema } from "@/internal/domain/model/chat/message-attachment.schema.js";
import type { MessageRepository } from "@/internal/domain/repo/chat/port/message.port.js";
import type { SessionRepository } from "@/internal/domain/repo/chat/port/session.port.js";
import type { VfsEntryRepository } from "@/internal/domain/repo/vfs/port/vfs-entry.port.js";
import type { LongTaskHooks } from "@/internal/domain/component/abort/abort-scope.js";
import type { Outcome } from "@/internal/errors/outcome.js";
import { Maintenance } from "@/internal/infra/task-scheduler/maintenance-registry.js";
import type { MessageCheckpointRepository } from "@/internal/domain/repo/message-checkpoint/port/message-checkpoint.port.js";
import { SESSION_KKV_DOMAIN_USAGE_STATS, USAGE_STATS_TOOL_USE_COUNT_KEY } from "@/internal/domain/model/session-kkv/session-kkv-domains.js";
import { AppError } from "@/internal/errors/app-error.js";
import { Result } from "@/internal/errors/either.js";
import { SessionApiPromptTokenEntry } from "@/internal/domain/repo/tokenizer/session-api-prompt-token-store.js";
import { SessionKkvServiceFactory } from "@/internal/bootstrap/session-kkv/create-session-kkv-service.js";
import { TruncateTail } from "@/internal/bootstrap/message-checkpoint/checkpoint-repo-wiring.js";
import { MessageCheckpointFactory } from "@/internal/bootstrap/message-checkpoint/message-checkpoint-factory.js";
import { SqliteMessageRepository } from "@/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import { LogFactory } from "@/internal/infra/log/logger.js";
import { UsageRecord } from "@/internal/domain/component/usage/build-usage-record.js";
import { MessageLedger } from "@/internal/domain/manager/chat/message-ledger.manager.js";
import { MessageDeletionChain } from "@/internal/domain/manager/chat/message-deletion-chain.manager.js";
import { MessageFork } from "@/internal/domain/manager/chat/message-fork.manager.js";
import type { MessageService } from "../port.js";

const log = LogFactory.create("chat.message");

/** Dependencies for {@link DefaultMessageService}. */
interface MessageServiceDeps {
    readonly conn: TdbcConnection;
    readonly sessions: SessionRepository;
    readonly messages: MessageRepository;
    readonly vfs: VfsEntryRepository;
    readonly checkpoints: MessageCheckpointRepository;
}

/**
 * Message service with monotonic `seq` and fork support.
 */
export class DefaultMessageService implements MessageService {
    constructor(private readonly deps: MessageServiceDeps) {}

    /**
   * 失效该会话的 API prompt 占用（进程内热层 + session KKV 行双删）。
   *
   * 本类只持有 conn：就地建一个 SessionKkvService（无状态、只是仓储包装），
   * 与 message-transcript-effects / run-compaction 的失效口径一致。所有调用点
   * 都在 `conn.transaction` 块外，KKV 删除已 await（失败只吞 warn，不冒泡）。
   */
    private async invalidatePromptTokens(sessionId: string): Promise<void> {
        await SessionApiPromptTokenEntry.invalidate(SessionKkvServiceFactory.create(this.deps.conn), sessionId);
    }

    /**
   * 失效该会话的工具调用数缓存（usage_stats.toolUseCount，纯加速数据：
   * 失败只影响下次读数现算，best-effort 不冒泡）。
   *
   * 失效口径（见 session-kkv-domains 的 usage_stats 域注释）：新增含
   * tool_use 的消息 / 编辑 / 删除 / 回滚截断。hide/show 不失效——计数含
   * hidden 行，可见性变化不改计数。纯文本追加不失效（不触发无谓重算）。
   *
   * 失效写法是**哨兵空串**而非 delete（cr-fix-spec-r2 s3/B-1）：读口
   * 「现算回填」与失效存在竞态——SELECT 快照与回填 set 之间隔数百毫秒
   * 解压循环，delete 先落、陈旧 set 后写会让失效被覆盖且不自愈；哨兵让
   * 读口回填前能复核「原值是否仍等于 miss 时所见」，不等即放弃回填。
   */
    private async invalidateToolUseCount(sessionId: string): Promise<void> {
        try {
            await SessionKkvServiceFactory.create(this.deps.conn).set(sessionId, SESSION_KKV_DOMAIN_USAGE_STATS, USAGE_STATS_TOOL_USE_COUNT_KEY, "");
        } catch (error) {
            log.warn(`工具调用数缓存失效失败（下次读数将现算）：${error instanceof Error ? error.message : String(error)}`);
        }
    }

    listBySession(sessionId: string, options?: { includeHidden?: boolean }, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>> {
        return this.deps.messages.listBySession(sessionId, options, hooks);
    }

    listMessageHeadersBySession(sessionId: string): Promise<ChatMessageHeader[]> {
        return this.deps.messages.listMessageHeadersBySession(sessionId);
    }

    listBySessionFromSeq(sessionId: string, fromSeq: number, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>> {
        return this.deps.messages.listBySessionFromSeq(sessionId, fromSeq, hooks);
    }

    listBySessionTail(sessionId: string, options: { limit: number }, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>> {
        return this.deps.messages.listBySessionTail(sessionId, options.limit, hooks);
    }

    listBySessionTailOfRole(sessionId: string, options: { role: string; limit: number }, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>> {
        return this.deps.messages.listBySessionTailOfRole(sessionId, options.role, options.limit, hooks);
    }

    listBySessionPage(sessionId: string, options: { limit: number; beforeSeq?: number }, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>> {
        return this.deps.messages.listBySessionPage(sessionId, options.limit, options.beforeSeq, hooks);
    }

    async get(id: string): Promise<Result<ChatMessageData, AppError>> {
        const message = await this.deps.messages.findById(id);
        if (message == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${id}`, kind: "message", id, messageId: id }));
        }
        return Result.ok(message);
    }

    async append(sessionId: string, role: string, content: MessageContent, options?: Parameters<MessageService["append"]>[3]): Promise<Result<ChatMessageData, AppError>> {
        const session = await this.deps.sessions.findById(sessionId);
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
        const seq = await this.deps.messages.nextSeq(sessionId);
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
        // 记账点（唯一）的事务体（消息 + 账本同事务）在 MessageLedger。
        const usageRecord = UsageRecord.buildFromMessage(message);
        await this.deps.conn.transaction(async (tx) => {
            await MessageLedger.appendInTransaction(tx, { message, usageRecord });
        });
        // 消息「增」不再失效 API 占用（统计优先口径，2026-09-29 真机复验拍板）：
        // 纯追加由读口的「基线 + anchorSeq 之后追加消息的增量估算」覆盖（metric
        // 同款），失效反而会让 run 起步的压缩评估与 chip 首帧跌回估算档（评估
        // 已 preferEstimate 廉价即回，真正多付的是 UI 刷新路径的后台精确计数）。
        // 删除/改写/隐藏类路径（delete/updateContent/hide/show/hideRange/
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
        const message = await this.deps.messages.findById(id);
        if (message == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${id}`, kind: "message", id, messageId: id }));
        }

        const session = await this.deps.sessions.findById(message.sessionId);
        if (session == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${message.sessionId}`, kind: "session", id: message.sessionId }));
        }

        await this.deps.conn.transaction(async (tx) => {
            await MessageDeletionChain.deleteInTransaction(tx, { sessionId: message.sessionId, messageId: id });
        });
        // 提交后安排清理（§3.5 安排点②）：被删锚点释放的版本行交 version-cleanup
        // 现算回收，孤儿 record 交 checkpoint-record-gc。
        Maintenance.schedule(this.deps.conn, "version-cleanup", "checkpoint-record-gc");
        await this.invalidatePromptTokens(message.sessionId);
        await this.invalidateToolUseCount(message.sessionId);
        return Result.ok(undefined);
    }

    async updateContent(messageId: string, content: MessageContent): Promise<Result<ChatMessageData, AppError>> {
        const parsedContent = MessageContentParse.parseValue(content);
        if (!parsedContent.ok) {
            return Result.err(parsedContent.error);
        }
        // 正文替换收进事务（行缺失即抛、不留半写状态）。序列化与压缩编码都
        // 下沉到 repository（port 签名为 MessageContent 对象）。
        // read 引用换算（旧 blocks −1、新 blocks +1）已随 E1 清理版退役。
        await this.deps.conn.transaction(async (tx) => {
            const messages = new SqliteMessageRepository(tx);
            const existing = await messages.findById(messageId);
            if (existing == null) {
                throw new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${messageId}`, kind: "message", id: messageId, messageId });
            }
            const updated = await messages.updateContent(messageId, parsedContent.value);
            if (!updated) {
                throw new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${messageId}`, kind: "message", id: messageId, messageId });
            }
        });
        const message = await this.get(messageId);
        if (!message.ok) return message;
        await this.invalidatePromptTokens(message.value.sessionId);
        await this.invalidateToolUseCount(message.value.sessionId);
        return Result.ok(message.value);
    }

    /** nm-style: keep-public — MessageService 端口方法（runtime.messages 跨端契约）；fork 状态机权威在 MessageFork。 */
    fork(sessionId: string, upToMessageId: string, hooks?: LongTaskHooks): Promise<Outcome<ChatSession>> {
        return MessageFork.fork({ conn: this.deps.conn, sessions: this.deps.sessions, messages: this.deps.messages }, { sessionId, upToMessageId, hooks });
    }

    async hide(messageId: string): Promise<Result<void, AppError>> {
        const existing = await this.deps.messages.findById(messageId);
        if (existing == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${messageId}`, kind: "message", id: messageId, messageId }));
        }
        const updated = await this.deps.messages.updateHidden(messageId, true);
        if (!updated) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${messageId}`, kind: "message", id: messageId, messageId }));
        }
        await this.invalidatePromptTokens(existing.sessionId);
        return Result.ok(undefined);
    }

    async show(messageId: string): Promise<Result<void, AppError>> {
        const existing = await this.deps.messages.findById(messageId);
        if (existing == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${messageId}`, kind: "message", id: messageId, messageId }));
        }
        const updated = await this.deps.messages.updateHidden(messageId, false);
        if (!updated) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${messageId}`, kind: "message", id: messageId, messageId }));
        }
        await this.invalidatePromptTokens(existing.sessionId);
        return Result.ok(undefined);
    }

    async hideRange(sessionId: string, fromSeq: number, toSeq: number): Promise<Result<number, AppError>> {
        // Verify session exists
        const session = await this.deps.sessions.findById(sessionId);
        if (session == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
        }
        const count = await this.deps.messages.updateHiddenRange(sessionId, fromSeq, toSeq, true);
        if (count > 0) {
            await this.invalidatePromptTokens(sessionId);
        }
        return Result.ok(count);
    }

    async showRange(sessionId: string, fromSeq: number, toSeq: number): Promise<Result<number, AppError>> {
        // Verify session exists
        const session = await this.deps.sessions.findById(sessionId);
        if (session == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
        }
        const count = await this.deps.messages.updateHiddenRange(sessionId, fromSeq, toSeq, false);
        if (count > 0) {
            await this.invalidatePromptTokens(sessionId);
        }
        return Result.ok(count);
    }

    /** nm-style: keep-public — MessageService 端口方法，chat-agent-session 经端口单点调用；实现无法脱离接口内联。 */
    async truncateAfter(sessionId: string, afterMessageId: string | null): Promise<Result<void, AppError>> {
        const session = await this.deps.sessions.findById(sessionId);
        if (session == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
        }

        if (afterMessageId == null) {
            // anchor 为 null → 清空整 session：清空事务体（产出写集合的读留在事务内）
            // 在 MessageDeletionChain.clearSessionInTransaction。
            await this.deps.conn.transaction(async (tx) => {
                await MessageDeletionChain.clearSessionInTransaction(tx, sessionId);
            });
            // 清空整 session 也删了全部锚点：提交后安排清理（安排点②）。
            Maintenance.schedule(this.deps.conn, "version-cleanup", "checkpoint-record-gc");
            await this.invalidatePromptTokens(sessionId);
            await this.invalidateToolUseCount(sessionId);
            return Result.ok(undefined);
        }

        const anchor = await this.deps.messages.findById(afterMessageId);
        if (anchor == null || anchor.sessionId !== sessionId) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${afterMessageId}`, kind: "message", id: afterMessageId, sessionId, messageId: afterMessageId }));
        }

        // tail 截断核心与回滚 / 批量删共用 `TruncateTail.truncate`：删除链、backfill
        // 游标、Composer 状态条域的清理只有一份实现（读也一并留在事务内，产出写集合）。
        // 版本行回收交删锚点链提交后的清理安排（Step 7 统一接线），截断本身不做。
        await this.deps.conn.transaction(async (tx) => {
            await TruncateTail.truncate(MessageCheckpointFactory.createTruncateTailDeps(tx), { sessionId, afterSeq: anchor.seq });
        });
        // tail 截断删了锚点行：提交后安排清理（安排点②，变更点 24 的缺口就此消除）。
        Maintenance.schedule(this.deps.conn, "version-cleanup", "checkpoint-record-gc");
        await this.invalidatePromptTokens(sessionId);
        await this.invalidateToolUseCount(sessionId);
        return Result.ok(undefined);
    }
}
