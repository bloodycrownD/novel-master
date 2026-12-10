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
import { AssertionError } from "@/api/common/assert.js";
import type { ChatPartsService, ChatLinkRouteParams } from "../port/chat-parts.port.js";
import type { ChatLinkRoute } from "@/api/model/chat/chat-link-route.js";
import type { VfsService } from "@/internal/domain/model/vfs/vfs-service.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";

/** R9 链接路由管理器的装配期挂载入参（探测通道由装配面绑定本进程会话树）。 */
export interface ChatPartsLinkRouting {
    /** 会话树探测通道（与 runtime 契约 `vfs()` 同引用；探测只读 list 单层列举）。 */
    readonly sessionVfs: () => VfsService;
}

/** 无状态纯规则 + R9 编排单例（双端 renderer / main / hook 共用同一零件本体）。 */
export class DefaultChatPartsService implements ChatPartsService {
    private linkRouter: ChatLinkRouter | undefined;

    /** 装配期挂载 R9 链接路由管理器（成员调用前必须完成；重复挂载覆盖）。 */
    // nm-style: keep-public — 装配接缝：唯一调用点是 desktop runtime 装配面，内联会把 core 内部 ChatLinkRouter 的构造暴露给 apps（破坏分层）；本方法独占私有字段 linkRouter 的写入，承载 chatLinkRoute 的装配不变量。
    mountLinkRouting(deps: ChatPartsLinkRouting): void {
        this.linkRouter = new ChatLinkRouter(deps.sessionVfs);
    }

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

    // nm-style: keep-public — R4 跨层唯一入口：ChatLinkResolver 住 core internal，生产调用方在 desktop main 与 mobile repo/logic 经端口消费，薄门面保留。
    isHttpLink(url: string): boolean {
        return ChatLinkResolver.isHttp(url);
    }

    notFoundMessage(path: string) {
        return ChatLinkResolver.notFoundMessage(path);
    }

    /** R9 链接点击意图三步：逐方法转调 ChatLinkRouter（根推导与探测都在管理器内部）。 */
    // nm-style: keep-public — R4 跨层唯一入口：唯一生产调用方在 desktop IPC（messages.ts 经端口消费），ChatLinkRouter 与装配不变量（linkRouter 私有字段）都在 core 内部，物理上无法内联。
    chatLinkRoute(params: ChatLinkRouteParams): Promise<Result<ChatLinkRoute, AppError>> {
        const router = this.linkRouter;
        // nm-throw: keep — 装配不变量破坏（本成员被调用前装配面必须 mountLinkRouting；装配缺失是装配代码写错，静默只会掩盖根因），按总纲走 AssertionError，不占产品码，依赖方 IPC 兜底转码收口
        if (router == null) throw new AssertionError("ChatParts.chatLinkRoute：链接路由管理器未挂载（装配缺失）");
        return router.route(params);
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

    // nm-style: keep-public — R4 跨层唯一入口：VfsToolFilePath 住 core internal，生产调用方在 desktop IPC 与 mobile repo 经端口消费，薄门面保留。
    toolCardPath(toolName: string, input: Record<string, unknown> | null | undefined) {
        return VfsToolFilePath.resolve(toolName, input);
    }
}

export const ChatParts = new DefaultChatPartsService();
