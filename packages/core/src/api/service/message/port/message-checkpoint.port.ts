/**
 * 消息 checkpoint 服务端口（`@novel-master/core/service/message`）：
 * checkpoint 捕获与回滚，实现是 MessageCheckpointManager。
 *
 * @module api/service/message/port/message-checkpoint.port
 */

/**
 * 消息 checkpoint 服务契约：捕获与回滚。
 */
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";

export interface MessageCheckpointService {
    /** capture 事务（扫描持锁 + 建点）。 */
    capture(sessionId: string, projectId: string, messageId: string): Promise<Result<void, AppError>>;
    /** 回滚到一条消息：工作区退回它的快照，再删掉它和它后面的全部消息。 */
    rollbackTo(messageId: string): Promise<Result<void, AppError>>;
    /** 只删对话：删掉这条消息和它后面的全部消息，工作区文件不动。 */
    truncateFrom(messageId: string): Promise<Result<void, AppError>>;
}
