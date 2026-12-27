/**
 * Default SessionFsService implementation.
 *
 * @module api/service/session-fs/impl/session-fs.service
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { MessageRollbackService, SessionFsService } from "../port/session-fs.port.js";
import type { RollbackOptions } from "@/internal/domain/manager/message/message-rollback.manager.js";

/** SessionFsService 门面：两个回滚方法逐层转调 RollbackWithDraftManager。 */
export class DefaultSessionFsService implements SessionFsService {
    private get rollbackManager(): Pick<MessageRollbackService, "rollbackAssistant" | "rollbackUser"> {
        return CoreContainer.get("rollbackWithDraftManager");
    }

    async rollbackAssistant(sessionId: string, anchorMessageId: string, options?: RollbackOptions): Promise<Result<void, AppError>> {
        return this.rollbackManager.rollbackAssistant(sessionId, anchorMessageId, options);
    }

    async rollbackUser(sessionId: string, anchorMessageId: string, options?: RollbackOptions): Promise<Result<void, AppError>> {
        return this.rollbackManager.rollbackUser(sessionId, anchorMessageId, options);
    }
}
