/**
 * 会话消息回滚服务的手机端实现：sessionFs 条目的同参薄委托 + 回滚失败分流
 * 三查询的 messageCheckpoint 转接（Core parity with CLI）。端口见
 * `../port/message-rollback.port.ts`。
 */
import {Services} from '@/lib/service/registry';
import type {MessageRollbackService as MessageRollbackServicePort} from '../port/message-rollback.port';

// nm-style: keep-public — 登记行 messageRollback 的服务类（registry.ts 唯一消费，spec §3.2）
export class MessageRollbackService implements MessageRollbackServicePort {
    // 两个核心服务都走条目（sessionFs / messageCheckpoint）：取值属性，调用时才查登记表。
    private get sessionFs() {
        return Services.get('sessionFs');
    }
    private get messageCheckpoint() {
        return Services.get('messageCheckpoint');
    }

    readonly rollback: MessageRollbackServicePort['rollback'] = (scope, messageId, options) => this.sessionFs.rollbackFilesToMessage(scope.sessionId, scope.projectId, messageId, options);
    readonly isRevisionBackfillRequired: MessageRollbackServicePort['isRevisionBackfillRequired'] = error => this.messageCheckpoint.isRevisionBackfillRequired(error);
    readonly readRevisionBackfillMissingPaths: MessageRollbackServicePort['readRevisionBackfillMissingPaths'] = error => this.messageCheckpoint.readRevisionBackfillMissingPaths(error);
    readonly isVfsDegradable: MessageRollbackServicePort['isVfsDegradable'] = error => this.messageCheckpoint.isVfsDegradable(error);
}
