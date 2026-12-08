/**
 * Default SessionFsService implementation.
 *
 * @module api/service/session-fs/impl/session-fs.service
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { RollbackOptions } from "@/internal/domain/manager/message-checkpoint/rollback-flow.manager.js";
import type { DefaultMessageRollbackService } from "@/internal/domain/manager/message-checkpoint/message-rollback.manager.js";
import type { SessionFsService } from "../port/session-fs.port.js";

/** Dependencies for {@link DefaultSessionFsService}. */
interface SessionFsServiceDeps {
    readonly messageRollback: DefaultMessageRollbackService;
}

/**
 * Thin facade over {@link DefaultMessageRollbackService} for cross-app rollback API stability.
 */
export class DefaultSessionFsService implements SessionFsService {
    constructor(private readonly deps: SessionFsServiceDeps) {}

    /** nm-style: keep-public — SessionFsService 端口方法；DefaultMessageRollbackService 是唯一实现，这里只做分层门面。 */
    async rollbackFilesToMessage(sessionId: string, projectId: string, messageId: string, options?: RollbackOptions): Promise<Result<void, AppError>> {
        return this.deps.messageRollback.rollbackToMessage(sessionId, projectId, messageId, options);
    }
}
