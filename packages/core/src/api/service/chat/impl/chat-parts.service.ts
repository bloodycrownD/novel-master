/**
 * Default chat parts service（服务规则整改 §一表 6-16 + R9/R18）：方法体一行
 * 转调零件本体（成员名逐字保留）——参数原样、返回原对象、异常通道不变。零件
 * 本体已全部收回 `internal/domain/component/chat`。
 *
 * @module api/service/chat/impl/chat-parts
 */

import { ChatMessageClassifier } from "@/internal/domain/component/message/chat-message.classifier.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { AttachmentXmlCodec } from "@/internal/domain/component/chat/attachment/attachment-xml-codec.js";
import { composerAtPath } from "@/internal/domain/component/chat/composer-at-path-editor.js";
import { composerChips } from "@/internal/domain/component/chat/composer-chip-calculator.js";
import { ChatLinkResolver } from "@/internal/domain/component/chat/chat-link-target-resolver.js";
import { SkillToolRefResolver } from "@/internal/domain/component/chat/skill-tool-ref-resolver.js";
import { RollbackConfirmView } from "@/internal/domain/component/message/rollback-confirm.js";
import { MessageBodyText } from "@/internal/domain/component/message/message-body-text-formatter.js";
import { VfsToolFilePath } from "@/internal/domain/component/chat/vfs-tool-file-path-resolver.js";
import type { ChatPartsService, ChatLinkRouteParams } from "../port/chat-parts.port.js";
import type { ChatLinkRoute } from "@/api/model/chat/chat-link-route.js";
import { TextBlock } from "@/api/model/message/content-block.js";
import type { ContentBlock } from "@/api/model/message/content-block.js";
import type { NovelMasterChatMessage } from "@/api/model/message/message.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";

/** 无状态纯规则 + R9 编排单例（双端 renderer / main / hook 共用同一零件本体）。 */
export class DefaultChatPartsService implements ChatPartsService {
    isUndoSendEligible(message: Parameters<ChatPartsService["isUndoSendEligible"]>[0]): boolean {
        return ChatMessageClassifier.isUndoSendEligible(message);
    }

    isPlainUserText(message: Parameters<ChatPartsService["isPlainUserText"]>[0]): boolean {
        return ChatMessageClassifier.isPlainUserText(message);
    }

    editableText(message: Parameters<ChatPartsService["editableText"]>[0]): string | null {
        return ChatMessageClassifier.editableText(message);
    }

    decodeAnnotateDrafts(attachments: Parameters<ChatPartsService["decodeAnnotateDrafts"]>[0]) {
        return AttachmentXmlCodec.decodeAnnotateDrafts(attachments);
    }

    /** R18 消息编辑合并：替换进首个 text 块、非文本块保序。 */
    applyTextEdit(message: NovelMasterChatMessage, editedText: string): Result<NovelMasterChatMessage, AppError> {
        const blocks: ContentBlock[] = [];
        let textReplaced = false;
        for (const block of message.content) {
            if (block.type === "text") {
                if (!textReplaced) {
                    blocks.push(new TextBlock(editedText));
                    textReplaced = true;
                }
            } else {
                blocks.push(block);
            }
        }
        return Result.ok({ ...message, content: blocks });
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

    // nm-style: keep-public — R4 跨层唯一入口：ChatLinkResolver 住 core internal，生产调用方在 mobile repo/logic（chat-link-nav 外跳分流）经端口消费，薄门面保留。
    isHttpLink(url: string): boolean {
        return ChatLinkResolver.isHttp(url);
    }

    notFoundMessage(path: string) {
        return ChatLinkResolver.notFoundMessage(path);
    }

    /** R9 链接点击意图三步：逐方法转调 ChatLinkRouter（根推导与探测都在管理器内部；探测通道由管理器经 vfs 行取值属性自取，装配期挂载已取消）。 */
    // nm-style: keep-public — R4 跨层唯一入口：原唯一生产调用方在 desktop IPC（messages.ts 经端口消费），已随桌面端删除、现无生产消费；撤口需连动 port 成员与 chatLinkRouter 行登记（core-rows.test 有登记断言），待统一退役。ChatLinkRouter 住 core internal。
    chatLinkRoute(params: ChatLinkRouteParams): Promise<Result<ChatLinkRoute, AppError>> {
        return CoreContainer.get("chatLinkRouter").route(params);
    }

    fromInput(toolName: string, input: Record<string, unknown> | null | undefined, projectId?: string) {
        return SkillToolRefResolver.fromInput(toolName, input, projectId);
    }

    descriptor(mode: Parameters<ChatPartsService["descriptor"]>[0], kind: Parameters<ChatPartsService["descriptor"]>[1], ctx?: { missingPaths?: readonly string[] }) {
        return RollbackConfirmView.descriptor(mode, kind, ctx);
    }

    fromBlocks(blocks: Parameters<ChatPartsService["fromBlocks"]>[0]) {
        return MessageBodyText.fromBlocks(blocks);
    }

    // nm-style: keep-public — R4 跨层唯一入口：VfsToolFilePath 住 core internal，生产调用方在 mobile（ToolCallCard 经 chat.repository 端口）消费，薄门面保留。
    toolCardPath(toolName: string, input: Record<string, unknown> | null | undefined) {
        return VfsToolFilePath.resolve(toolName, input);
    }
}
