/**
 * Chat 域消息 key 契约。
 *
 * 文案本体在 `resources/i18n/chat.yaml 的 chat 段（gen-i18n-catalog.mjs 生成 generated-chat-catalog.ts）`；本文件只定义 key 与
 * descriptor 类型，不包含任何用户可见文本。
 *
 * @module domain/component/chat/i18n/keys
 */

import type { MessageDescriptor } from "@/api/common/i18n/index.js";

export const CHAT_MESSAGE_KEYS = [
    "chat.rollback.confirm.primary.undo_send",
    "chat.rollback.confirm.primary.rewind",
    "chat.rollback.confirm.degraded.undo_send",
    "chat.rollback.confirm.degraded.rewind",
    "chat.rollback.confirm.backfill",
    "chat.rollback.confirm.backfill.file",
    "chat.rollback.confirm.backfill.file.empty",
    "chat.rollback.confirm.backfill.tail.undo_send",
    "chat.rollback.confirm.backfill.tail.rewind",
] as const;

export type ChatMessageKey = (typeof CHAT_MESSAGE_KEYS)[number];
export type ChatMessageDescriptor = MessageDescriptor<ChatMessageKey>;
