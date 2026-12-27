/**
 * 回滚与批注草稿处理。
 *
 * 回滚失败时草稿一律不动；成功后助手锚点清空该会话草稿，用户锚点保留未发送草稿
 * 并补入锚点附件解析出的批注草稿（锚点消息在回滚中被删除，附件需在回滚前读取）。
 *
 * @module domain/manager/message/rollback-with-draft
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import { AttachmentXmlCodec } from "@/internal/domain/component/chat/attachment/attachment-xml-codec.js";
import type { RollbackOptions } from "@/internal/domain/manager/message/message-rollback.manager.js";
import { Result } from "@/api/common/errors/result.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { NovelMasterChatMessage } from "@/api/model/message/message.js";

/** 回滚 + 批注草稿处理管理器（草稿存储为登记表常驻内部行 chatAnnotateDraftStore）。 */
export class RollbackWithDraftManager {
    private get messageRepository() { return CoreContainer.get("messageRepository"); }

    /** 回滚事务通道（messageRollbackManager 行）。 */
    private get rollback() { return CoreContainer.get("messageRollbackManager"); }

    /** 批注草稿进程内 store（常驻内部行）。 */
    private get chatAnnotateDraftStore() { return CoreContainer.get("chatAnnotateDraftStore"); }

    /** 回滚到助手消息锚点，成功后清空该会话批注草稿。 */
    async rollbackAssistant(sessionId: string, anchorMessageId: string, options?: RollbackOptions): Promise<Result<void, AppError>> {
        const rolled = await this.rollback.rollbackAssistant(sessionId, anchorMessageId, options);
        if (!rolled.ok) {
            return Result.err(rolled.error);
        }
        this.chatAnnotateDraftStore.clear(sessionId);
        return Result.ok(undefined);
    }

    /** 回滚到用户消息锚点，成功后把锚点附件解析出的批注草稿加回草稿存储。 */
    async rollbackUser(sessionId: string, anchorMessageId: string, options?: RollbackOptions): Promise<Result<void, AppError>> {
        const found = await this.messageRepository.queryById(anchorMessageId);
        if (!found.ok) {
            return Result.err(found.error);
        }
        const anchorAttachments: NovelMasterChatMessage["attachments"] | null = found.value?.attachments ?? null;
        const rolled = await this.rollback.rollbackUser(sessionId, anchorMessageId, options);
        if (!rolled.ok) {
            return Result.err(rolled.error);
        }
        for (const draft of AttachmentXmlCodec.decodeAnnotateDrafts(anchorAttachments)) {
            this.chatAnnotateDraftStore.add(sessionId, draft);
        }
        return Result.ok(undefined);
    }
}
