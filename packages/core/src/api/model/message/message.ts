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
import type { MessageAttachment } from "./message-attachment.schema.js";
import { MessageExtra } from "./message-extra.js";
import { MessageUsage } from "@/api/model/message/message-usage.js";

type NovelMasterChatMessageFields = {
    id: string;
    sessionId: string;
    seq: number;
    role: string;
    content: MessageContent;
    provider: string | null;
    modelName?: string | null;
    createdAtMs: number;
    hidden: boolean;
    attachments?: readonly MessageAttachment[];
    usage?: MessageUsage;
    extra?: MessageExtra;
};

/** A single message in a session, ordered by `seq` (持久化/IPC 的纯数据形状). */
export class NovelMasterChatMessage {
    readonly id?: string;
    readonly sessionId?: string;
    readonly seq?: number;
    readonly role: string;
    readonly content: MessageContent;
    readonly provider?: string | null;
    /**
     * 产生本条 assistant 消息的厂商模型 id（`llm_saved_model.vendor_model_id`，
     * 映射 `chat_message.model_name` 列）。老消息缺列/NULL → `null`。
     */
    declare readonly modelName?: string | null;
    readonly createdAtMs?: number;
    /** Whether this message is hidden from LLM prompt rendering. */
    readonly hidden?: boolean;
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

    constructor(builder: NovelMasterChatMessageBuilder) {
        this.id = builder.fields.id;
        this.sessionId = builder.fields.sessionId;
        this.seq = builder.fields.seq;
        this.role = builder.fields.role;
        this.content = builder.fields.content;
        this.provider = builder.fields.provider;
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
    }

    static builder(): NovelMasterChatMessageBuilder {
        return new NovelMasterChatMessageBuilder();
    }

    /** 存储行 → 消息；正文不是带 `blocks` 数组的 JSON 对象归 `CHAT_MESSAGE_CORRUPT`。 */
    static fromRow(row: Row): Result<StoredNovelMasterChatMessage, AppError> {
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
            attachments = parsedAttachments.value as MessageAttachment[];
        }
        const message = NovelMasterChatMessage.builder()
            .id(messageId)
            .sessionId(String(row.session_id))
            .seq(Number(row.seq))
            .role(String(row.role))
            .content(blocks)
            .provider(Coerce.nullableText(row.provider))
            .modelName(Coerce.nullableText(row.model_name))
            .createdAtMs(Number(row.created_at_ms))
            .hidden(Number(row.hidden) === 1)
            .attachments(attachments)
            .usage(MessageUsage.fromRow(row))
            .extra(MessageExtra.fromJson(row.extra_json))
            .build();
        return Result.ok(message as StoredNovelMasterChatMessage);
    }
}

/**
 * 存储读出且管理器补齐后的消息：这几个由管理器/存储保证非空的字段在类型上收窄为必填。
 * 读口（fromRow / 仓储 / 管理器）返回本类型，消费方无需逐处判 undefined。
 */
export type StoredNovelMasterChatMessage = NovelMasterChatMessage & {
    readonly id: string;
    readonly sessionId: string;
    readonly seq: number;
    readonly provider: string | null;
    readonly createdAtMs: number;
    readonly hidden: boolean;
};

/** 逐步给字段，`build()` 出消息；可选字段给了 `undefined` 等于没给。 */
class NovelMasterChatMessageBuilder {
    readonly fields: NovelMasterChatMessageFields = {
        id: "",
        sessionId: "",
        seq: 0,
        role: "",
        content: [],
        provider: null,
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

    provider(provider: string | null | undefined) {
        if (provider !== undefined) {
            this.fields.provider = provider;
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

    build(): NovelMasterChatMessage {
        return new NovelMasterChatMessage(this);
    }
}