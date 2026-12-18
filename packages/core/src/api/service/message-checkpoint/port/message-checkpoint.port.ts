/**
 * 消息 checkpoint 服务端口（`@novel-master/core/service/message-checkpoint`）：
 * checkpoint 捕获与回滚错误谓词（layer-exports-plan §3.2 message-checkpoint 行 svc + H1 §4-63）。
 * 实现由 MessageCheckpointFactory.create 装配；谓词方法是对
 * `component/message-checkpoint/rollback-error-guards` 同一函数的逐字转调——
 * 同一谓词、错误对象原样传入、判定结果不变。
 *
 * @module api/service/message-checkpoint/port/message-checkpoint.port
 */

/**
 * 消息 checkpoint 服务契约：捕获与 session 回滚专用错误守卫
 * （按 key 判定 AppError，沿 cause 链回溯到链尾）。
 */
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";

export interface MessageCheckpointService {
    /** capture 事务（扫描持锁 + 建点）。 */
    capture(sessionId: string, projectId: string, messageId: string): Promise<Result<void, AppError>>;
    /** 判断错误是否可降级为仅截断消息（含 cause 链）。 */
    isVfsDegradable(error: unknown): boolean;
    /** 删除指定消息的 checkpoint 锚点（幂等；无 checkpoint 时 repo 层不抛错）。 */
    release(sessionId: string, messageId: string): Promise<Result<void, AppError>>;
}
