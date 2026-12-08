/**
 * Chat message model.
 *
 * @module domain/model/chat/message
 */

export type { MessageContent } from "./content-block.js";
export type { MessageAttachment } from "./message-attachment.schema.js";

import type { MessageContent } from "./content-block.js";
import type { MessageAttachment } from "./message-attachment.schema.js";
import type { MessageUsage } from "@/internal/domain/model/chat/message-usage.js";

/** A single message in a session, ordered by `seq` (持久化/IPC 的纯数据形状). */
export interface ChatMessageData {
    readonly id: string;
    readonly sessionId: string;
    readonly seq: number;
    readonly role: string;
    readonly content: MessageContent;
    readonly provider: string | null;
    /**
   * 产生本条 assistant 消息的服务商配置 id（`llm_saved_model.provider_id`，
   * 映射 `chat_message.provider_id` 列），写入时快照：服务商后续改名/删除
   * 不回写历史行。老消息缺列/NULL → `null`（统计归「其他」桶）。
   */
    readonly providerId?: string | null;
    /**
   * 产生本条 assistant 消息的厂商模型 id（`llm_saved_model.vendor_model_id`，
   * 映射 `chat_message.model_name` 列）。老消息缺列/NULL → `null`。
   */
    readonly modelName?: string | null;
    readonly raw: Record<string, unknown> | null;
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
}

/**
 * 消息头投影（无正文）：depth/区间类逻辑只需要 id/seq/role/hidden 的轻量
 * 场景（压缩 hide 动作、置位锚定）专用——SQL 不取 content 列，跳过全量
 * 解压。需要正文检查时（如 tool_result 锚定）按窗口补拉全量行。
 */
export interface ChatMessageHeader {
    readonly id: string;
    readonly sessionId: string;
    readonly seq: number;
    readonly role: string;
    readonly hidden: boolean;
    readonly createdAtMs: number;
}
