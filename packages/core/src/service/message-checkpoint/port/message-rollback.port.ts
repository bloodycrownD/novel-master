/**
 * Message-level workspace rollback port.
 *
 * 契约类型（RollbackOptions / RollbackProbe）本体在
 * `domain/manager/message-checkpoint/rollback-flow`，本文件只保留 service 侧既有
 * 导入路径（public barrel 与消费方不变）。
 *
 * @module service/message-checkpoint/message-rollback.port
 */

import type { AppError } from "@/errors/app-error.js";
import type { Result } from "@/errors/either.js";

export type { RollbackOptions, RollbackProbe } from "@/domain/manager/message-checkpoint/rollback-flow.manager.js";
import type { RollbackOptions } from "@/domain/manager/message-checkpoint/rollback-flow.manager.js";

/**
 * Restores the session work tree to an anchor message checkpoint and truncates tail messages.
 */
export interface MessageRollbackService {
    /**
   * Rolls back to `anchorMessageId`: forward-restore file tree, delete tail messages/checkpoints, GC revisions.
   */
    rollbackToMessage(
        sessionId: string,
        projectId: string,
        anchorMessageId: string,
        options?: RollbackOptions
    ): Promise<Result<void, AppError>>;
}
