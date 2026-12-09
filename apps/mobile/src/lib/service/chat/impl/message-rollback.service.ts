/**
 * 会话消息回滚服务的手机端实现：runtime.sessionFs 的同参薄委托 + 回滚失败分流
 * 三查询的 messageCheckpoint 转接（Core parity with CLI）。端口见
 * `../port/message-rollback.port.ts`。
 */
import type {MessageRollbackServiceDeps, MessageRollbackService as MessageRollbackServicePort} from '../port/message-rollback.port';

// nm-style: keep-public — 登记行 messageRollback 的工厂（registry.ts 唯一消费，spec §3.2）
export function createMessageRollback(deps: MessageRollbackServiceDeps): MessageRollbackServicePort {
    return {
        rollback: (scope, messageId, options) => deps.sessionFs.rollbackFilesToMessage(scope.sessionId, scope.projectId, messageId, options),
        isRevisionBackfillRequired: error => deps.messageCheckpoint.isRevisionBackfillRequired(error),
        readRevisionBackfillMissingPaths: error => deps.messageCheckpoint.readRevisionBackfillMissingPaths(error),
        isVfsDegradable: error => deps.messageCheckpoint.isVfsDegradable(error),
    };
}
