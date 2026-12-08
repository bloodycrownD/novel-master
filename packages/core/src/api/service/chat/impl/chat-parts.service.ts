/**
 * Default chat parts service（layer-exports-plan §3.2 chat 行 H1 §4-24~30）：
 * 方法体一行转调 `domain/component` 零件本体——参数原样、返回原对象、
 * 异常通道不变。
 *
 * @module api/service/chat/impl/chat-parts.service
 */

import { composerAtPath } from "@/internal/domain/component/chat/composer/composer-at-path.js";
import { composerChips } from "@/internal/domain/component/chat/composer/composer-chips.js";
import { ChatLinkResolver } from "@/internal/domain/component/chat/resolve-chat-link-target.js";
import { SkillToolRefResolver } from "@/internal/domain/component/chat/skill-tool-ref.js";
import { ChatMessage } from "@/internal/domain/component/chat/message/chat-message.js";
import { MessageMetadata } from "@/internal/domain/model/chat/message-metadata.js";
import { AttachmentXmlCodec } from "@/internal/domain/component/chat/attachment/attachment-xml-codec.js";
import { VfsToolFilePath } from "@/internal/domain/component/tool/vfs-tool-file-path.js";
import type { ChatPartsService } from "../port/chat-parts.port.js";

/** 无状态纯规则单例（双端 renderer / main / hook 共用同一零件本体）。 */
export const ChatParts: ChatPartsService = {
    detectAtPathQuery(text, cursor, trigger) {
        return composerAtPath.detectQuery(text, cursor, trigger);
    },
    formatAtPathToken(path, isDir) {
        return composerAtPath.formatToken(path, isDir);
    },
    replaceAtPathToken(text, cursor, start, token) {
        return composerAtPath.replaceToken(text, cursor, start, token);
    },
    atPathTokensFromPickerSelection(selectedDirs, selectedFiles) {
        return composerAtPath.tokensFromPickerSelection(selectedDirs, selectedFiles);
    },
    partitionComposerChips(attachments) {
        return composerChips.partition(attachments);
    },
    isHttpChatLink(href) {
        return ChatLinkResolver.isHttp(href);
    },
    resolveChatLink(href) {
        return ChatLinkResolver.resolve(href);
    },
    chatLinkNotFoundMessage(path) {
        return ChatLinkResolver.notFoundMessage(path);
    },
    parseSkillToolRef(toolName, input, projectId) {
        return SkillToolRefResolver.fromInput(toolName, input, projectId);
    },
    isUndoSendEligible(message) {
        return ChatMessage.from(message).isUndoSendEligible();
    },
    isPlainUserText(message) {
        return ChatMessage.from(message).isPlainUserText();
    },
    editableText(message) {
        return ChatMessage.from(message).editableText();
    },
    readMessageMetadata(raw) {
        return MessageMetadata.read(raw);
    },
    decodeAnnotateDrafts(attachments) {
        return AttachmentXmlCodec.decodeAnnotateDrafts(attachments);
    },
    resolveVfsToolFilePath(toolName, input) {
        return VfsToolFilePath.resolve(toolName, input);
    },
};
