/**
 * Default SessionFsService implementation.
 *
 * @module api/service/session-fs/impl/session-fs.service
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { MessageRollbackService } from "../port/session-fs.port.js";
import type { RollbackOptions } from "@/internal/domain/manager/message-checkpoint/message-rollback.manager.js";
import type { RollbackWithDraftParams } from "@/internal/domain/manager/chat/rollback-with-draft.manager.js";
import type { SessionFsService } from "../port/session-fs.port.js";

/**
 * Thin facade over {@link MessageRollbackManager} for cross-app rollback API stability.
 *
 * 本服务只消费 rollbackToMessage 一个回滚成员；回滚状态机与提交后收口都在回滚管理器内。
 */
export class DefaultSessionFsService implements SessionFsService {
    private get messageRollbackManager(): Pick<MessageRollbackService, "rollbackToMessage"> { return CoreContainer.get("messageRollbackManager"); }

    async rollbackFilesToMessage(sessionId: string, projectId: string, messageId: string, options?: RollbackOptions): Promise<Result<void, AppError>> {
        return this.messageRollbackManager.rollbackToMessage(sessionId, projectId, messageId, options);
    }

    async rollbackWithDraft(params: RollbackWithDraftParams): Promise<Result<void, AppError>> {
        return CoreContainer.get("rollbackWithDraftManager").rollbackWithDraft(params);
    }
}
