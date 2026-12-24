/**
 * Chat message model.
 *
 * @module domain/model/message/message
 */

export type { MessageContent } from "./content-block.js";
export type { MessageAttachment } from "./message-attachment.schema.js";

import type { Row } from "@/api/driver/tdbc.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Coerce } from "@/api/common/util/coerce.js";
import { Json } from "@/api/common/util/json.js";
import { Guards } from "@/api/common/util/guards.js";
import type { MessageContent } from "./content-block.js";
import { MessageAttachmentSchema, type MessageAttachment } from "./message-attachment.schema.js";
import { MessageExtra } from "./message-extra.js";
import { MessageUsage } from "@/internal/domain/model/message/message-usage.js";

/** A single message in a session, ordered by `seq` (持久化/IPC 的纯数据形状). */
export interface ChatMessageData {
    readonly id: string;
    readonly sessionId: string;
    readonly seq: number;
    readonly role: string;
    readonly content: MessageContent;
    readonly provider: string | null;
    /**
   * 产生本条 assistant 消息的厂商模型 id（`llm_saved_model.vendor_model_id`，
   * 映射 `chat_message.model_name` 列）。老消息缺列/NULL → `null`。
   */
    readonly modelName?: string | null;
    readonly createdAtMs: number;
    /** Whether this message is hidden from LLM prompt rendering. */
    readonly hidden: boolean;
    /**
   * 结构化附件（与 `attachments_json` 双向映射）。
   * 缺列/NULL → `undefined`；`content_json` 永不写 wrap XML。
   */
    readonly attachments?: readonly MessageAttachment[];
    /**
   * LLM token usage（assistant message 持久化的 prompt/completion/total tokens）。
   * 老消息缺列/NULL → `undefined`。
   */
    readonly usage?: MessageUsage;
    /**
   * 厂商响应里跟着消息走的非内容字段（与 `extra_json` 双向映射）。
   * 老消息缺列/NULL → `undefined`。
   */
    readonly extra?: MessageExtra;
}

export const ChatMessageData = {
    /** 存储行 → 消息；正文解析失败归 `CHAT_MESSAGE_CORRUPT`。 */
    fromRow(row: Row): Result<ChatMessageData, AppError> {
        const parsed = Json.parseText(String(row.content_json));
        const blocks = parsed.ok && Guards.isRecord(parsed.value) && Array.isArray(parsed.value.blocks) ? (parsed.value.blocks as unknown as MessageContent["blocks"]) : undefined;
        if (blocks == null) {
            const cause = parsed.ok ? "content_json 缺少 blocks 数组" : parsed.error.message;
            return Result.err(new AppError("CHAT_MESSAGE_CORRUPT", { detail: `chat_message ${String(row.id)} content_json 损坏：${cause}`, messageId: String(row.id), field: "content_json" }));
        }
        const attachments = MessageAttachmentSchema.parseJson(Coerce.nullableText(row.attachments_json));
        const usage = MessageUsage.fromRow(row);
        const extra = MessageExtra.fromJson(row.extra_json);
        return Result.ok({
            id: String(row.id),
            sessionId: String(row.session_id),
            seq: Number(row.seq),
            role: String(row.role),
            content: { blocks },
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
