/**
 * Chat 零件服务 port（layer-exports-plan §3.2 chat 行 H1 §4-24~30）：消息值
 * 判定与附件 XML 解码的对外协议边界，方法体逐字转调 `domain/component` 零件
 * 本体——XML 形态不变。composer `@路径` / chip、聊天链接、技能卡、元数据、
 * 工具卡路径的纯零件成员已改 `@novel-master/core/common` 直接导出
 * （composerAtPath / composerChips / ChatLinkResolver / SkillToolRefResolver /
 * MessageMetadata / VfsToolFilePath），不再占端口成员。
 *
 * @module api/service/chat/port/chat-parts.port
 */

import type { ChatMessage } from "@/internal/domain/component/chat/message/chat-message.js";
import type { ChatMessageData } from "@/api/model/chat/message.js";
import type { AnnotateDraft } from "@/api/model/chat/annotate-draft.schema.js";
import type { MessageAttachment } from "@/api/model/chat/message-attachment.schema.js";
import type { MessageMetadata } from "@/api/common/chat/message-metadata.js";

/** 消息值判定与规则方法的入参形态：幂等（领域实例或纯数据均可）。 */
export type ChatMessageLike = ChatMessageData | ChatMessage;

/** 元数据读取结果（类型随端口同居转出）。 */
export type { MessageMetadata };

/**
 * Chat 零件服务（无状态纯规则，单例经服务出口转出）。
 */
export interface ChatPartsService {
    /** 是否为 plain text user Undo Send 锚点。 */
    isUndoSendEligible(message: ChatMessageLike): boolean;

    /** 是否为 plain user 文本（含「只有批注、无正文」）。 */
    isPlainUserText(message: ChatMessageLike): boolean;

    /** 提取可编辑正文（仅 text 块；多段以双换行拼接）。 */
    editableText(message: ChatMessageLike): string | null;

    /** 从消息附件解码批注草稿 XML（形态与原 codec 逐位一致）。 */
    decodeAnnotateDrafts(attachments: readonly MessageAttachment[] | null | undefined): AnnotateDraft[];
}
