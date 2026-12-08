/**
 * 会话消息回滚服务的手机端端口（Core parity with CLI）：消息长按回滚的唯一通道。
 * 实现住 `../impl/message-rollback.service.ts`。
 */
import type {RollbackOptions} from '@novel-master/core/service/message-checkpoint';
import type {AppError, Result} from '@novel-master/core/common';
import type {MobileNovelMasterRuntime} from '@/lib/manager/runtime.port';

type RollbackScope = {readonly projectId: string; readonly sessionId: string};

export interface MessageRollbackService {
    rollback(runtime: MobileNovelMasterRuntime, scope: RollbackScope, messageId: string, options?: RollbackOptions): Promise<Result<void, AppError>>;
}
