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
import { MessageUsage } from "@/api/model/message/message-usage.js";

type NovelMasterChatMessageFields = {
    id: string;
    sessionId: string;
    seq: number;
    role: string;
    content: MessageContent;
    modelName?: string | null;
    createdAtMs: number;
    hidden: boolean;
    attachments?: readonly MessageAttachment[];
    usage?: MessageUsage;
    extra?: MessageExtra;
    snapshotVersion?: string | null;
};

/** A single message in a session, ordered by `seq` (持久化/IPC 的纯数据形状). */
export class NovelMasterChatMessage {
    readonly id: string;
    readonly sessionId: string;
    readonly seq: number;
    readonly role: string;
    readonly content: MessageContent;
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
    /** 本条消息的快照截断点（`chat_message.snapshot_version`）；null 表示没有快照，空串表示拍快照时工作区没有任何版本。 */
    declare readonly snapshotVersion?: string | null;

    constructor(builder: NovelMasterChatMessageBuilder) {
        this.id = builder.fields.id;
        this.sessionId = builder.fields.sessionId;
        this.seq = builder.fields.seq;
        this.role = builder.fields.role;
        this.content = builder.fields.content;
        if (builder.fields.modelName != null) {
            this.modelName = builder.fields.modelName;
        }
        this.createdAtMs = builder.fields.createdAtMs;
        this.hidden = builder.fields.hidden;
        if (builder.fields.attachments != null) {
            this.attachments = builder.fields.attachments;
        }
        if (builder.fields.usage != null) {
            this.usage = builder.fields.usage;
        }
        if (builder.fields.extra != null) {
            this.extra = builder.fields.extra;
        }
        if (builder.fields.snapshotVersion != null) {
            this.snapshotVersion = builder.fields.snapshotVersion;
        }
    }

    static builder(): NovelMasterChatMessageBuilder {
        return new NovelMasterChatMessageBuilder();
    }

    /** 存储行 → 消息；正文不是带 `blocks` 数组的 JSON 对象归 `CHAT_MESSAGE_CORRUPT`。 */
    static fromRow(row: Row): Result<NovelMasterChatMessage, AppError> {
        const messageId = String(row.id);
        const parsed = Json.parseText(String(row.content_json));
        if (!parsed.ok) {
            return Result.err(new AppError("CHAT_MESSAGE_CORRUPT", { detail: `chat_message ${messageId} content_json 不是合法 JSON：${parsed.error.message}`, messageId, field: "content_json" }));
        }
        if (!Guards.isRecord(parsed.value) || !Array.isArray(parsed.value.blocks)) {
            return Result.err(new AppError("CHAT_MESSAGE_CORRUPT", { detail: `chat_message ${messageId} content_json 缺少 blocks 数组`, messageId, field: "content_json" }));
        }
        const blocks: MessageContent = parsed.value.blocks;
        let attachments: MessageAttachment[] | undefined;
        if (row.attachments_json != null && row.attachments_json !== "") {
            const parsedAttachments = Json.parseArray(String(row.attachments_json));
            if (!parsedAttachments.ok) {
                return Result.err(new AppError("CHAT_MESSAGE_CORRUPT", { detail: `chat_message ${messageId} attachments_json 不是合法 JSON 数组：${parsedAttachments.error.message}`, messageId, field: "attachments_json" }));
            }
            // 旧格式附件在这里读成新形态；没有对应形态的旧记录与坏条目逐条丢弃，不牵连消息。
            attachments = parsedAttachments.value.flatMap((item) => {
                const decoded = MessageAttachmentSchema.decode(item);
                return decoded.ok && decoded.value != null ? [decoded.value] : [];
            });
            if (attachments.length === 0) {
                attachments = undefined;
            }
        }
        const message = NovelMasterChatMessage.builder()
            .id(messageId)
            .sessionId(String(row.session_id))
            .seq(Number(row.seq))
            .role(String(row.role))
            .content(blocks)
            .modelName(Coerce.nullableText(row.model_name))
            .createdAtMs(Number(row.created_at_ms))
            .hidden(Number(row.hidden) === 1)
            .attachments(attachments)
            .usage(MessageUsage.fromRow(row))
            .extra(MessageExtra.fromJson(row.extra_json))
            .snapshotVersion(Coerce.nullableText(row.snapshot_version))
            .build();
        return Result.ok(message);
    }
}

/** 逐步给字段，`build()` 出消息；可选字段给了 `undefined` 等于没给。 */
class NovelMasterChatMessageBuilder {
    readonly fields: NovelMasterChatMessageFields = {
        id: "",
        sessionId: "",
        seq: 0,
        role: "",
        content: [],
        createdAtMs: 0,
        hidden: false,
    };

    /** 以一条已有消息为底，再用链上的调用覆盖；值为 `undefined` 的不带进来。 */
    merge(fields: Partial<NovelMasterChatMessage>) {
        for (const [key, value] of Object.entries(fields)) {
            if (value !== undefined) {
                Object.assign(this.fields, { [key]: value });
            }
        }
        return this;
    }

    id(id: string) {
        this.fields.id = id;
        return this;
    }

    sessionId(sessionId: string) {
        this.fields.sessionId = sessionId;
        return this;
    }

    seq(seq: number) {
        this.fields.seq = seq;
        return this;
    }

    role(role: string) {
        this.fields.role = role;
        return this;
    }

    content(content: MessageContent | undefined) {
        if (content !== undefined) {
            this.fields.content = content;
        }
        return this;
    }

    modelName(modelName: string | null | undefined) {
        if (modelName !== undefined) {
            this.fields.modelName = modelName;
        }
        return this;
    }

    createdAtMs(createdAtMs: number) {
        this.fields.createdAtMs = createdAtMs;
        return this;
    }

    hidden(hidden: boolean) {
        this.fields.hidden = hidden;
        return this;
    }

    attachments(attachments: readonly MessageAttachment[] | null | undefined) {
        if (attachments != null) {
            this.fields.attachments = attachments;
        }
        return this;
    }

    usage(usage: MessageUsage | undefined) {
        if (usage !== undefined) {
            this.fields.usage = usage;
        }
        return this;
    }

    extra(extra: MessageExtra | undefined) {
        if (extra !== undefined) {
            this.fields.extra = extra;
        }
        return this;
    }

    snapshotVersion(snapshotVersion: string | null | undefined) {
        if (snapshotVersion !== undefined) {
            this.fields.snapshotVersion = snapshotVersion;
        }
        return this;
    }

    build(): NovelMasterChatMessage {
        return new NovelMasterChatMessage(this);
    }
}