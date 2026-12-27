/**
 * Default SessionFsService implementation.
 *
 * @module api/service/session-fs/impl/session-fs.service
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { SessionFsService } from "../port/session-fs.port.js";

/** SessionFsService 门面：两个回滚方法逐层转调 RollbackWithDraftManager。 */
export class DefaultSessionFsService implements SessionFsService {
    private get rollbackManager(): SessionFsService {
        return CoreContainer.get("rollbackWithDraftManager");
    }

    async rollbackTo(sessionId: string, messageId: string): Promise<Result<void, AppError>> {
        return this.rollbackManager.rollbackTo(sessionId, messageId);
    }

    async truncateFrom(sessionId: string, messageId: string): Promise<Result<void, AppError>> {
        return this.rollbackManager.truncateFrom(sessionId, messageId);
    }
}
