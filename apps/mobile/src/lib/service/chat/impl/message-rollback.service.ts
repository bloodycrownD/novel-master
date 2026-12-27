/**
 * 会话消息回滚服务的手机端实现：isVfsDegradable 的 messageCheckpoint 转接。
 * 端口见 `../port/message-rollback.port.ts`。
 */
import {Container} from '@/lib/container';
import type {MessageRollbackService as MessageRollbackServicePort} from '../port/message-rollback.port';

// nm-style: keep-public — 登记行 messageRollback 的服务类（registry.ts 唯一消费，spec §3.2）
export class MessageRollbackService implements MessageRollbackServicePort {
    private get messageCheckpoint() {
        return Container.get('messageCheckpoint');
    }

    isVfsDegradable(error: unknown): boolean {
        return this.messageCheckpoint.isVfsDegradable(error);
    }
}
