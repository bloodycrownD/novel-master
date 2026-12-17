/**
 * 会话消息回滚服务的手机端实现：sessionFs 条目的同参薄委托 + 回滚失败分流
 * isVfsDegradable 的 messageCheckpoint 转接（Core parity with CLI）。端口见
 * `../port/message-rollback.port.ts`。
 */
import {Container} from '@/lib/container';
import type {AppError, Result} from '@novel-master/core/common';
import type {RollbackOptions} from '@novel-master/core/service/message-checkpoint';
import type {MessageRollbackService as MessageRollbackServicePort, RollbackScope} from '../port/message-rollback.port';

// nm-style: keep-public — 登记行 messageRollback 的服务类（registry.ts 唯一消费，spec §3.2）
export class MessageRollbackService implements MessageRollbackServicePort {
    // 两个核心服务都走条目（sessionFs / messageCheckpoint）：取值属性，调用时才查登记表。
    private get sessionFs() {
        return Container.get('sessionFs');
    }
    private get messageCheckpoint() {
        return Container.get('messageCheckpoint');
    }

    rollback(scope: RollbackScope, messageId: string, options?: RollbackOptions): Promise<Result<void, AppError>> {
        return this.sessionFs.rollbackFilesToMessage(scope.sessionId, scope.projectId, messageId, options);
    }

    isVfsDegradable(error: unknown): boolean {
        return this.messageCheckpoint.isVfsDegradable(error);
    }
}
