/**
 * 回滚与批注草稿处理。
 *
 * 回滚失败时草稿一律不动；成功后，回滚的是用户消息就把它的附件解析成批注草稿补回去，
 * 否则清空该会话的批注草稿（消息在回滚中被删除，附件要在回滚前读取）。
 *
 * @module domain/manager/message/rollback-with-draft
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import { AttachmentXmlCodec } from "@/internal/domain/component/chat/attachment/attachment-xml-codec.js";
import { ChatMessageClassifier } from "@/internal/domain/component/message/chat-message.classifier.js";
import { Result } from "@/api/common/errors/result.js";
import { AppError } from "@/api/common/errors/app-error.js";

/** 回滚 + 批注草稿处理管理器（草稿存储为登记表常驻内部行 chatAnnotateDraftStore）。 */
export class RollbackWithDraftManager {
    private get messageRepository() { return CoreContainer.get("messageRepository"); }

    /** 回滚事务通道（messageCheckpointManager 行）。 */
    private get rollback() { return CoreContainer.get("messageCheckpointManager"); }

    /** 批注草稿进程内 store（常驻内部行）。 */
    private get chatAnnotateDraftStore() { return CoreContainer.get("chatAnnotateDraftStore"); }

    /** 回滚到一条消息并处理批注草稿。 */
    async rollbackTo(messageId: string): Promise<Result<void, AppError>> {
        return this.withDraft(messageId, () => this.rollback.rollbackTo(messageId));
    }

    /** 只删对话并处理批注草稿。 */
    async truncateFrom(messageId: string): Promise<Result<void, AppError>> {
        return this.withDraft(messageId, () => this.rollback.truncateFrom(messageId));
    }

    /** 先读这条消息（附件要在它被删前读出来），执行回滚；成功后用户消息的附件还原成草稿，其余清空该会话草稿。 */
    private async withDraft(messageId: string, run: () => Promise<Result<void, AppError>>): Promise<Result<void, AppError>> {
        const found = await this.messageRepository.queryById(messageId);
        const foundMessage = found.ensure((message) => message != null, new AppError("SESSION_FS_ROLLBACK_MESSAGE_NOT_FOUND", { descriptor: { key: "error.session_fs.rollback_message_not_found", params: { message_id: messageId } } as const, messageId }));
        if (!foundMessage.ok) {
            return Result.err(foundMessage.error);
        }
        const message = foundMessage.value;
        const { sessionId } = message;
        const rolled = await run();
        if (!rolled.ok) {
            return Result.err(rolled.error);
        }
        if (message != null && ChatMessageClassifier.isUndoSendEligible(message)) {
            for (const draft of AttachmentXmlCodec.decodeAnnotateDrafts(message.attachments)) {
                this.chatAnnotateDraftStore.add(sessionId, draft);
            }
        } else {
            this.chatAnnotateDraftStore.clear(sessionId);
        }
        return Result.ok(undefined);
    }
}
