/**
 * Default chat parts service（服务规则整改 §一表 6-16 + R9/R18）：方法体一行
 * 转调零件本体（成员名逐字保留）——参数原样、返回原对象、异常通道不变。零件
 * 本体已全部收回 `internal/domain/component/chat`。
 *
 * @module api/service/chat/impl/chat-parts
 */

import { ChatMessage } from "@/internal/domain/component/chat/message/chat-message.js";
import { AttachmentXmlCodec } from "@/internal/domain/component/chat/attachment/attachment-xml-codec.js";
import { composerAtPath } from "@/internal/domain/component/chat/composer-at-path.js";
import { composerChips } from "@/internal/domain/component/chat/composer-chips.js";
import { ChatLinkResolver } from "@/internal/domain/component/chat/resolve-chat-link-target.js";
import { SkillToolRefResolver } from "@/internal/domain/component/chat/skill-tool-ref.js";
import { MessageMetadata } from "@/internal/domain/component/chat/message-metadata.js";
import { RollbackConfirmView } from "@/internal/domain/component/chat/rollback-confirm.js";
import { MessageBodyText } from "@/internal/domain/component/chat/message-body-text.js";
import { VfsToolFilePath } from "@/internal/domain/component/chat/vfs-tool-file-path.js";
import { ChatLinkRouter } from "@/internal/domain/manager/chat/chat-link-route.manager.js";
import type { ChatPartsService, ChatLinkRouteParams } from "../port/chat-parts.port.js";
import type { ChatLinkRoute } from "@/api/model/chat/chat-link-route.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";

/** 无状态纯规则 + R9 编排单例（双端 renderer / main / hook 共用同一零件本体）。 */
export class DefaultChatPartsService implements ChatPartsService {
    isUndoSendEligible(message: Parameters<ChatPartsService["isUndoSendEligible"]>[0]): boolean {
        return ChatMessage.from(message).isUndoSendEligible();
    }

    isPlainUserText(message: Parameters<ChatPartsService["isPlainUserText"]>[0]): boolean {
        return ChatMessage.from(message).isPlainUserText();
    }

    editableText(message: Parameters<ChatPartsService["editableText"]>[0]): string | null {
        return ChatMessage.from(message).editableText();
    }

    decodeAnnotateDrafts(attachments: Parameters<ChatPartsService["decodeAnnotateDrafts"]>[0]) {
        return AttachmentXmlCodec.decodeAnnotateDrafts(attachments);
    }

    /** R18 消息编辑合并：规则本体在 ChatMessage.applyTextEdit，此处包 Result 通道。 */
    applyTextEdit(message: Parameters<ChatPartsService["applyTextEdit"]>[0], editedText: string) {
        return Result.ok({ ...message, content: ChatMessage.from(message).applyTextEdit(editedText) });
    }

    formatToken(path: string, isDir: boolean) {
        return composerAtPath.formatToken(path, isDir);
    }

    tokensFromPickerSelection(selectedDirs: Iterable<string>, selectedFiles: Iterable<string>) {
        return composerAtPath.tokensFromPickerSelection(selectedDirs, selectedFiles);
    }

    detectQuery(text: string, cursor: number, trigger?: "@" | "$") {
        return composerAtPath.detectQuery(text, cursor, trigger);
    }

    replaceToken(text: string, cursor: number, start: number, token: string) {
        return composerAtPath.replaceToken(text, cursor, start, token);
    }

    partition<T extends { readonly source: string; readonly action?: string }>(attachments: readonly T[]) {
        return composerChips.partition(attachments);
    }

    resolve(href: string): string | null {
        return ChatLinkResolver.resolve(href);
    }

    isHttpLink(url: string): boolean {
        return ChatLinkResolver.isHttp(url);
    }

    notFoundMessage(path: string) {
        return ChatLinkResolver.notFoundMessage(path);
    }

    /** R9 链接点击意图三步：编排住 ChatLinkRouter（候选根探测经核心 VFS）。 */
    chatLinkRoute(params: ChatLinkRouteParams): Promise<Result<ChatLinkRoute, AppError>> {
        return ChatLinkRouter.route(params.target, params.roots, params.vfs);
    }

    fromInput(toolName: string, input: Record<string, unknown> | null | undefined, projectId?: string) {
        return SkillToolRefResolver.fromInput(toolName, input, projectId);
    }

    fromOutput(toolName: string, output: unknown, projectId?: string) {
        return SkillToolRefResolver.fromOutput(toolName, output, projectId);
    }

    read(raw: Record<string, unknown> | null | undefined) {
        return MessageMetadata.read(raw);
    }

    descriptor(mode: Parameters<ChatPartsService["descriptor"]>[0], kind: Parameters<ChatPartsService["descriptor"]>[1], ctx?: { missingPaths?: readonly string[] }) {
        return RollbackConfirmView.descriptor(mode, kind, ctx);
    }

    fromBlocks(blocks: Parameters<ChatPartsService["fromBlocks"]>[0]) {
        return MessageBodyText.fromBlocks(blocks);
    }

    toolCardPath(toolName: string, input: Record<string, unknown> | null | undefined) {
        return VfsToolFilePath.resolve(toolName, input);
    }
}

export const ChatParts = new DefaultChatPartsService();
