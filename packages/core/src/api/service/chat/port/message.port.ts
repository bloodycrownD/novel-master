/**
 * Chat 消息能力契约：消息 CRUD / 分叉（chat 域的对外端口）。
 *
 * 原 port.ts 拆分落位（core-api-internal 接口布局统一）。
 *
 * 实现由 `api/service/chat/impl` 提供；工具与编排侧依赖本端口，不依赖 service。
 *
 * @module api/service/chat/port/message.port
 */
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import type { LongTaskHooks } from "@/api/model/abort/abort-scope.js";
import type {
    ChatMessageData,
    MessageAttachment,
    MessageContent,
} from "@/api/model/chat/message.js";
import type { MessageUsage } from "@/internal/domain/model/chat/message-usage.js";
import type { ChatSession } from "@/api/model/chat/session.js";

/**
 * Message CRUD and fork (branch) operations.
 *
 * 大结果集读口返回 `Outcome`：分片边界命中 `hooks.checkpoint` 时给
 * `cancelled` / `replaced`（中断不是错误，不返回半份结果），业务失败给
 * `failed`。未注入 hooks 的调用方拿到的中断分支恒不可达。
 */
export interface MessageService {
    /** `includeHidden: false` 只取可见消息（SQL 层过滤，不解压隐藏行正文）。 */
    listBySession(
        sessionId: string,
        options?: { includeHidden?: boolean },
        hooks?: LongTaskHooks
    ): Promise<Outcome<ChatMessageData[]>>;

    listBySessionTail(
        sessionId: string,
        options: { limit: number },
        hooks?: LongTaskHooks
    ): Promise<Outcome<ChatMessageData[]>>;
    listBySessionPage(
        sessionId: string,
        options: { limit: number; beforeSeq?: number },
        hooks?: LongTaskHooks
    ): Promise<Outcome<ChatMessageData[]>>;

    get(id: string): Promise<Result<ChatMessageData, AppError>>;

    append(
        sessionId: string,
        role: string,
        content: MessageContent,
        options?: {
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
        }
    ): Promise<Result<ChatMessageData, AppError>>;

    delete(id: string): Promise<Result<void, AppError>>;

    /** Replaces message content (e.g. user edit in mobile). */
    updateContent(
        messageId: string,
        content: MessageContent
    ): Promise<Result<ChatMessageData, AppError>>;

    /**
   * Creates a new session with source session VFS and messages up to `upToMessageId`.
   *
   * `hooks` 透传给上界读口与 `batchInsert`：中断在事务边界转
   * `throw createAbortError()` 整体回滚（不留半写 fork）。
   */
    fork(sessionId: string, upToMessageId: string, hooks?: LongTaskHooks): Promise<Outcome<ChatSession>>;

    /** Hide a range of messages by seq. Returns count of affected messages. */
    hideRange(sessionId: string, fromSeq: number, toSeq: number): Promise<Result<number, AppError>>;

    /** Show a range of messages by seq. Returns count of affected messages. */
    showRange(sessionId: string, fromSeq: number, toSeq: number): Promise<Result<number, AppError>>;
}
