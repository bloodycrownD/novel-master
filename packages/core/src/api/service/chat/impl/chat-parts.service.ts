/**
 * Default chat parts service（layer-exports-plan §3.2 chat 行 H1 §4-24~30）：
 * 方法体一行转调零件本体——参数原样、返回原对象、异常通道不变。composer
 * `@路径` / chip、聊天链接、技能卡、元数据、工具卡路径的纯零件成员已改
 * `@novel-master/core/common` 直接导出，不再占端口成员。
 *
 * @module api/service/chat/impl/chat-parts.service
 */

import { ChatMessage } from "@/internal/domain/component/chat/message/chat-message.js";
import { AttachmentXmlCodec } from "@/internal/domain/component/chat/attachment/attachment-xml-codec.js";
import type { ChatPartsService } from "../port/chat-parts.port.js";

/** 无状态纯规则单例（双端 renderer / main / hook 共用同一零件本体）。 */
export const ChatParts: ChatPartsService = {
    isUndoSendEligible(message) {
        return ChatMessage.from(message).isUndoSendEligible();
    },
    isPlainUserText(message) {
        return ChatMessage.from(message).isPlainUserText();
    },
    editableText(message) {
        return ChatMessage.from(message).editableText();
    },
    decodeAnnotateDrafts(attachments) {
        return AttachmentXmlCodec.decodeAnnotateDrafts(attachments);
    },
};
