/**
 * chat_message 存储行 ↔ 消息数据（列名 ↔ 驼峰字段）。
 *
 * 正文只有明文一种形态：content_json 直存 blocks JSON。
 *
 * @module domain/component/message/message-row.codec
 */

import type { Row } from "@/api/driver/tdbc.js";
import { Guards } from "@/api/common/util/guards.js";
import { Coerce } from "@/api/common/util/coerce.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { MessageContentCodec } from "@/internal/domain/component/message/message-content.codec.js";
import { MessageAttachmentSchema } from "@/api/model/message/message-attachment.schema.js";
import type { ChatMessageData } from "@/api/model/message/message.js";
import type { MessageExtra } from "@/api/model/message/message-extra.js";
import type { MessageUsage } from "@/internal/domain/model/message/message-usage.js";

export const MessageRowCodec = {
    /**
     * 消息 → 与 INSERT 列顺序对齐的参数对象。
     * 对象键顺序即列顺序：insert 走命名参数，insertBatch 的 Object.values 依赖此顺序。
     */
    toParams: (message: ChatMessageData): Record<string, unknown> => ({
        id: message.id,
        sessionId: message.sessionId,
        seq: message.seq,
        role: message.role,
        contentJson: MessageContentCodec.stringify(message.content),
        provider: message.provider,
        createdAtMs: message.createdAtMs,
        hidden: message.hidden ? 1 : 0,
        attachmentsJson: message.attachments == null || message.attachments.length === 0 ? null : JSON.stringify(message.attachments),
        promptTokens: message.usage?.promptTokens ?? null,
        completionTokens: message.usage?.completionTokens ?? null,
        totalTokens: message.usage?.totalTokens ?? null,
        cacheReadTokens: message.usage?.cacheReadTokens ?? null,
        cacheCreationTokens: message.usage?.cacheCreationTokens ?? null,
        modelName: message.modelName ?? null,
        firstTokenMs: message.usage?.firstTokenMs ?? null,
        durationMs: message.usage?.durationMs ?? null,
        extraJson: MessageRowCodec.toExtraJson(message.extra),
    }),

    /** MessageExtra → `extra_json` 列：没有 extra 时为 NULL。 */
    toExtraJson(extra: MessageExtra | null | undefined): string | null {
        return extra == null ? null : JSON.stringify(extra);
    },

    /** `extra_json` 列 → MessageExtra：空值、不是合法 JSON 或不是对象时按没有 extra。 */
    fromExtraJson(raw: unknown): MessageExtra | undefined {
        const text = Coerce.nullableText(raw);
        if (text == null || text === "") return undefined;
        try {
            const parsed: unknown = JSON.parse(text);
            return Guards.isRecord(parsed) ? (parsed as MessageExtra) : undefined;
        } catch {
            return undefined;
        }
    },

    /** 存储行 → 消息；正文解析失败归 `CHAT_MESSAGE_CORRUPT`。 */
    fromRow: (row: Row): Result<ChatMessageData, AppError> => {
        const content = MessageContentCodec.parse(String(row.content_json));
        if (!content.ok) {
            const cause = content.error instanceof Error ? content.error.message : String(content.error);
            return Result.err(new AppError("CHAT_MESSAGE_CORRUPT", { detail: `chat_message ${String(row.id)} content_json 损坏：${cause}`, messageId: String(row.id), field: "content_json" }));
        }
        const attachments = MessageAttachmentSchema.parseJson(Coerce.nullableText(row.attachments_json));
        // usage 列全空时保持「无 usage 属性」形状（条件 spread 保证空对象没有 key）。
        const usageFields: MessageUsage = {
            ...(row.prompt_tokens != null ? { promptTokens: Number(row.prompt_tokens) } : {}),
            ...(row.completion_tokens != null ? { completionTokens: Number(row.completion_tokens) } : {}),
            ...(row.total_tokens != null ? { totalTokens: Number(row.total_tokens) } : {}),
            ...(row.cache_read_tokens != null ? { cacheReadTokens: Number(row.cache_read_tokens) } : {}),
            ...(row.cache_creation_tokens != null ? { cacheCreationTokens: Number(row.cache_creation_tokens) } : {}),
            ...(row.first_token_ms != null ? { firstTokenMs: Number(row.first_token_ms) } : {}),
            ...(row.duration_ms != null ? { durationMs: Number(row.duration_ms) } : {}),
        };
        const usage: MessageUsage | undefined = Object.keys(usageFields).length > 0 ? usageFields : undefined;
        const extra = MessageRowCodec.fromExtraJson(row.extra_json);
        return Result.ok({
            id: String(row.id),
            sessionId: String(row.session_id),
            seq: Number(row.seq),
            role: String(row.role),
            content: content.value,
            provider: Coerce.nullableText(row.provider),
            modelName: Coerce.nullableText(row.model_name),
            createdAtMs: Number(row.created_at_ms),
            hidden: Number(row.hidden) === 1,
            ...(attachments != null ? { attachments } : {}),
            ...(usage != null ? { usage } : {}),
            ...(extra != null ? { extra } : {}),
        });
    },
} as const;
