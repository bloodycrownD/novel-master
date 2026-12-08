/**
 * 消息 checkpoint 服务端口（`@novel-master/core/service/message-checkpoint`）：
 * checkpoint 捕获 / 基线回补与回滚错误谓词（layer-exports-plan §3.2
 * message-checkpoint 行 svc + H1 §4-63）。实现由 MessageCheckpointFactory.create
 * 装配；谓词方法是对 `component/message-checkpoint/rollback-error-guards`
 * 同一函数的逐字转调——同一谓词、错误对象原样传入、判定结果不变。
 *
 * @module api/service/message-checkpoint/port/message-checkpoint.port
 */

import type { AbortScope } from "@/internal/domain/component/abort/abort-scope.js";

/**
 * 消息 checkpoint 服务契约：捕获 / 回补（run-agent-turn 发送编排单点消费）
 * 与 session 回滚专用错误守卫（按 key 判定 AppError，沿 cause 链回溯到链尾）。
 */
export interface MessageCheckpointService {
    /** capture 事务（扫描持锁 + 建点）。 */
    capture(sessionId: string, projectId: string, messageId: string): Promise<void>;
    /** backfill 三段式（段 0 短路判定 + 段 1 定位空窗 + 段 2 短事务补写）。 */
    backfillMissingBaselines(sessionId: string, projectId: string, scope?: AbortScope): Promise<void>;
    /** 判断是否为 revision 缺失需回补错误（含 cause 链；判的是链尾）。 */
    isRevisionBackfillRequired(error: unknown): boolean;
    /** 从回补错误链尾读取缺失快照的逻辑路径列表（details.missingLogicalPaths）。 */
    readRevisionBackfillMissingPaths(error: unknown): readonly string[];
    /** 判断错误是否可降级为仅截断消息（含 cause 链）。 */
    isVfsDegradable(error: unknown): boolean;
    /** 删除指定消息的 checkpoint 锚点（幂等；无 checkpoint 时 repo 层不抛错）。 */
    release(sessionId: string, messageId: string): Promise<void>;
}
