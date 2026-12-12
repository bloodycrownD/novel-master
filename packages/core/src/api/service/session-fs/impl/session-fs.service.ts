/**
 * Default SessionFsService implementation.
 *
 * @module api/service/session-fs/impl/session-fs.service
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import { CoreInternal } from "@/api/registry/core-internal.js";
import type { MessageRollbackService } from "../port/session-fs.port.js";
import type { RollbackOptions } from "@/internal/domain/manager/message-checkpoint/rollback-flow.manager.js";
import { RollbackWithDraftManager } from "@/internal/domain/manager/chat/rollback-with-draft.manager.js";
import type { RollbackWithDraftParams } from "@/internal/domain/manager/chat/rollback-with-draft.manager.js";
import type { SessionFsService } from "../port/session-fs.port.js";

/**
 * Thin facade over {@link DefaultMessageRollbackService} for cross-app rollback API stability.
 *
 * 依赖构造参数改取值属性：messageRollback 经 `messageRollback` 行取（§5.2 窄切片，
 * 本服务只消费 rollbackToMessage 一个回滚成员；类型标注管理器实现类——服务层边界
 * 守卫④清偿：行的 CoreSet 类型是服务端口形态，行值即该管理器类实例，2026-12-12）；
 * 回滚编排件 RollbackWithDraftManager 的装配已收进该管理器类内取值属性（对象装配
 * 拍板②），按次现造即可。
 */
export class DefaultSessionFsService implements SessionFsService {
    // nm-style: keep-local — 类型标注管理器实现类（服务层边界守卫④清偿，2026-12-12）。
    private get messageRollback(): Pick<MessageRollbackService, "rollbackToMessage"> { return CoreInternal.get("messageRollback"); }

    /** nm-style: keep-public — SessionFsService 端口方法；DefaultMessageRollbackService 是唯一实现，这里只做分层门面。 */
    async rollbackFilesToMessage(sessionId: string, projectId: string, messageId: string, options?: RollbackOptions): Promise<Result<void, AppError>> {
        return this.messageRollback.rollbackToMessage(sessionId, projectId, messageId, options);
    }

    /** nm-style: keep-public — R20 回滚与批注草稿处理合并成员；编排权威在 RollbackWithDraftManager。 */
    async rollbackWithDraft(params: RollbackWithDraftParams): Promise<Result<void, AppError>> {
        return new RollbackWithDraftManager().rollbackWithDraft(params);
    }
}
