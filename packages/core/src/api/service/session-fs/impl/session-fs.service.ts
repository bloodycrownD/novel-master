/**
 * Default SessionFsService implementation.
 *
 * @module api/service/session-fs/impl/session-fs.service
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { RollbackErrorGuards } from "@/internal/domain/component/message/rollback-error-guards.js";
import type { SessionFsService } from "../port/session-fs.port.js";

/** SessionFsService 门面：两个回滚方法逐层转调 SessionRollbackManager，降级谓词转调 RollbackErrorGuards。 */
export class DefaultSessionFsService implements SessionFsService {
    private get rollbackManager(): Pick<SessionFsService, "rollbackTo" | "truncateFrom"> {
        return CoreContainer.get("sessionRollbackManager");
    }

    async rollbackTo(messageId: string): Promise<Result<void, AppError>> {
        return this.rollbackManager.rollbackTo(messageId);
    }

    async truncateFrom(messageId: string): Promise<Result<void, AppError>> {
        return this.rollbackManager.truncateFrom(messageId);
    }

    isVfsDegradable(error: unknown): boolean {
        return RollbackErrorGuards.isVfsDegradable(error);
    }
}
