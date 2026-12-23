/**
 * Chat message model.
 *
 * @module domain/model/message/message
 */

export type { MessageContent } from "./content-block.js";
export type { MessageAttachment } from "./message-attachment.schema.js";

import type { MessageContent } from "./content-block.js";
import type { MessageAttachment } from "./message-attachment.schema.js";
import type { MessageExtra } from "./message-extra.js";
import type { MessageUsage } from "@/internal/domain/model/message/message-usage.js";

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
