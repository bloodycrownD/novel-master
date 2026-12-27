/**
 * Session 工作区回滚服务端口。
 *
 * @module api/service/session-fs/port/session-fs.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { RollbackOptions } from "@/internal/domain/manager/message/message-rollback.manager.js";

/** 会话工作区回滚入口：按锚点消息角色恢复工作区、截断消息并处理批注草稿。 */
export interface SessionFsService {
    /** 回滚到助手消息锚点：保留锚点，删除其后消息，工作区恢复到锚点快照（缺则向前找最近快照）。 */
    rollbackAssistant(sessionId: string, anchorMessageId: string, options?: RollbackOptions): Promise<Result<void, AppError>>;

    /** 回滚到用户消息锚点：删除锚点及其回复，工作区恢复到锚点之前最近快照（找不到才用锚点自身）。 */
    rollbackUser(sessionId: string, anchorMessageId: string, options?: RollbackOptions): Promise<Result<void, AppError>>;
}

/** 回滚编排窄切片：session-fs 门面依赖的两个回滚方法。 */
export interface MessageRollbackService {
    rollbackAssistant(sessionId: string, anchorMessageId: string, options?: RollbackOptions): Promise<Result<void, AppError>>;

    rollbackUser(sessionId: string, anchorMessageId: string, options?: RollbackOptions): Promise<Result<void, AppError>>;
}
