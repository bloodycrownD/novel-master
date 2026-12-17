/**
 * 会话消息回滚服务的手机端端口（Core parity with CLI）：消息长按回滚的唯一通道，
 * 外加回滚失败分流查询 isVfsDegradable（hook 失败分流的判别读口，spec §7.2）。
 * 实现住 `../impl/message-rollback.service.ts`。
 */
import type {RollbackOptions} from '@novel-master/core/service/message-checkpoint';
import type {AppError, Result} from '@novel-master/core/common';

export type RollbackScope = {readonly projectId: string; readonly sessionId: string};

export interface MessageRollbackService {
    rollback(scope: RollbackScope, messageId: string, options?: RollbackOptions): Promise<Result<void, AppError>>;
    /** 回滚失败分流：该错误是否可降级为跳过 VFS 对账继续回滚。 */
    isVfsDegradable(error: unknown): boolean;
}
