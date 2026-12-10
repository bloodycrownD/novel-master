/**
 * Default SessionFsService implementation.
 *
 * @module api/service/session-fs/impl/session-fs.service
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { ChatMessageData } from "@/api/model/chat/message.js";
import type { RollbackOptions } from "@/internal/domain/manager/message-checkpoint/rollback-flow.manager.js";
import type { DefaultMessageRollbackService } from "@/internal/domain/manager/message-checkpoint/message-rollback.manager.js";
import { RollbackWithDraftManager } from "@/internal/domain/manager/chat/rollback-with-draft.manager.js";
import type { RollbackWithDraftParams } from "@/internal/domain/manager/chat/rollback-with-draft.manager.js";
import type { SessionFsService } from "../port/session-fs.port.js";

/** Dependencies for {@link DefaultSessionFsService}. */
interface SessionFsServiceDeps {
    readonly messageRollback: DefaultMessageRollbackService;
    /** R20 锚点消息读口（事务前快照用）。 */
    readonly messages: {
        findById(id: string): Promise<ChatMessageData | null>;
    };
}

/**
 * Thin facade over {@link DefaultMessageRollbackService} for cross-app rollback API stability.
 */
export class DefaultSessionFsService implements SessionFsService {
    private readonly rollbackWithDraftManager: RollbackWithDraftManager;

    constructor(private readonly deps: SessionFsServiceDeps) {
        this.rollbackWithDraftManager = new RollbackWithDraftManager({ rollback: deps.messageRollback, messages: deps.messages });
    }

    /** nm-style: keep-public — SessionFsService 端口方法；DefaultMessageRollbackService 是唯一实现，这里只做分层门面。 */
    async rollbackFilesToMessage(sessionId: string, projectId: string, messageId: string, options?: RollbackOptions): Promise<Result<void, AppError>> {
        return this.deps.messageRollback.rollbackToMessage(sessionId, projectId, messageId, options);
    }

    /** nm-style: keep-public — R20 回滚与批注草稿处理合并成员；编排权威在 RollbackWithDraftManager。 */
    async rollbackWithDraft(params: RollbackWithDraftParams): Promise<Result<void, AppError>> {
        return this.rollbackWithDraftManager.rollbackWithDraft(params);
    }
}
