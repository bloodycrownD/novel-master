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
export class ChatMessageData {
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
    declare readonly modelName?: string | null;
    readonly createdAtMs: number;
    /** Whether this message is hidden from LLM prompt rendering. */
    readonly hidden: boolean;
    /**
     * 结构化附件（与 `attachments_json` 双向映射）。
     * 缺列/NULL → `undefined`；`content_json` 永不写 wrap XML。
     */
    declare readonly attachments?: readonly MessageAttachment[];
    /**
     * LLM token usage（assistant message 持久化的 prompt/completion/total tokens）。
     * 老消息缺列/NULL → `undefined`。
     */
    declare readonly usage?: MessageUsage;
    /**
     * 厂商响应里跟着消息走的非内容字段（与 `extra_json` 双向映射）。
     * 老消息缺列/NULL → `undefined`。
     */
    declare readonly extra?: MessageExtra;

    /** 字段对象（值为 `undefined` 的字段不带进实例）。 */
    constructor(fields: Omit<ChatMessageData, "attachments" | "usage" | "extra"> & { attachments?: readonly MessageAttachment[]; usage?: MessageUsage; extra?: MessageExtra }) {
        this.id = fields.id;
        this.sessionId = fields.sessionId;
        this.seq = fields.seq;
        this.role = fields.role;
        this.content = fields.content;
        this.provider = fields.provider;
        this.createdAtMs = fields.createdAtMs;
        this.hidden = fields.hidden;
        if (fields.modelName != null) {
            this.modelName = fields.modelName;
        }
        if (fields.attachments != null) {
            this.attachments = fields.attachments;
        }
        if (fields.usage != null) {
            this.usage = fields.usage;
        }
        if (fields.extra != null) {
            this.extra = fields.extra;
        }
    }

    /** 存储行 → 消息；正文不是带 `blocks` 数组的 JSON 对象归 `CHAT_MESSAGE_CORRUPT`。 */
    static fromRow(row: Row): Result<ChatMessageData, AppError> {
        const content = Json.parseAs(String(row.content_json), (value): value is MessageContent => Guards.isRecord(value) && Array.isArray(value.blocks));
        if (!content.ok) {
            return Result.err(new AppError("CHAT_MESSAGE_CORRUPT", { detail: `chat_message ${String(row.id)} content_json 不是带 blocks 数组的 JSON 对象`, messageId: String(row.id), field: "content_json" }));
        }
        return Result.ok(new ChatMessageData({ id: String(row.id), sessionId: String(row.session_id), seq: Number(row.seq), role: String(row.role), content: content.value, provider: Coerce.nullableText(row.provider), modelName: Coerce.nullableText(row.model_name), createdAtMs: Number(row.created_at_ms), hidden: Number(row.hidden) === 1, attachments: MessageAttachmentSchema.parseJson(Coerce.nullableText(row.attachments_json)) ?? undefined, usage: MessageUsage.fromRow(row), extra: MessageExtra.fromJson(row.extra_json) }));
    }
}
