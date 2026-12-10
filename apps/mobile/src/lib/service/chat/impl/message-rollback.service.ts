/**
 * 会话消息回滚服务的手机端实现：runtime.sessionFs 的同参薄委托 + 回滚失败分流
 * 三查询的 messageCheckpoint 转接（Core parity with CLI）。端口见
 * `../port/message-rollback.port.ts`。
 */
import type {MessageRollbackServiceDeps, MessageRollbackService as MessageRollbackServicePort} from '../port/message-rollback.port';

// nm-style: keep-public — 登记行 messageRollback 的服务类（registry.ts 唯一消费，spec §3.2）
export class MessageRollbackService implements MessageRollbackServicePort {
    constructor(private readonly deps: MessageRollbackServiceDeps) {}

    readonly rollback: MessageRollbackServicePort['rollback'] = (scope, messageId, options) => this.deps.sessionFs.rollbackFilesToMessage(scope.sessionId, scope.projectId, messageId, options);
    readonly isRevisionBackfillRequired: MessageRollbackServicePort['isRevisionBackfillRequired'] = error => this.deps.messageCheckpoint.isRevisionBackfillRequired(error);
    readonly readRevisionBackfillMissingPaths: MessageRollbackServicePort['readRevisionBackfillMissingPaths'] = error => this.deps.messageCheckpoint.readRevisionBackfillMissingPaths(error);
    readonly isVfsDegradable: MessageRollbackServicePort['isVfsDegradable'] = error => this.deps.messageCheckpoint.isVfsDegradable(error);
}
