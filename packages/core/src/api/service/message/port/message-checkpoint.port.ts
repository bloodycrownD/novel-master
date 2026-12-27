/**
 * 消息 checkpoint 服务端口（`@novel-master/core/service/message`）：
 * checkpoint 捕获、回滚与回滚错误谓词。
 * 实现是 MessageCheckpointManager；谓词方法是对
 * `component/message/rollback-error-guards` 同一函数的逐字转调——
 * 同一谓词、错误对象原样传入、判定结果不变。
 *
 * @module api/service/message/port/message-checkpoint.port
 */

/**
 * 消息 checkpoint 服务契约：捕获、回滚与 session 回滚专用错误守卫
 * （按 key 判定 AppError，沿 cause 链逐层查）。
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
    /** 判断错误是否可降级为仅截断消息（含 cause 链）。 */
    isVfsDegradable(error: unknown): boolean;
}
