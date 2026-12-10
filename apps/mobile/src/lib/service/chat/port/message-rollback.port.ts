/**
 * 会话消息回滚服务的手机端端口（Core parity with CLI）：消息长按回滚的唯一通道，
 * 外加回滚失败分流的三查询（isRevisionBackfillRequired / readRevisionBackfillMissingPaths /
 * isVfsDegradable——hook 失败分流的判别读口，spec §7.2）。实现住
 * `../impl/message-rollback.service.ts`。
 */
import type {RollbackOptions, MessageCheckpointService} from '@novel-master/core/service/message-checkpoint';
import type {SessionFsService} from '@novel-master/core/service/session-fs';
import type {AppError, Result} from '@novel-master/core/common';

/** MessageRollbackService 的声明式依赖（成员名 = 登记表条目名，spec §2.2）。 */
export interface MessageRollbackServiceDeps {
    readonly sessionFs: SessionFsService;
    readonly messageCheckpoint: MessageCheckpointService;
}

type RollbackScope = {readonly projectId: string; readonly sessionId: string};

export interface MessageRollbackService {
    rollback(scope: RollbackScope, messageId: string, options?: RollbackOptions): Promise<Result<void, AppError>>;
    /** 回滚失败分流：该错误是否要求补快照基线（hook 的 backfill 分支判别）。 */
    isRevisionBackfillRequired(error: unknown): boolean;
    /** 回滚失败分流：backfill 分支要向用户展示的缺失路径清单。 */
    readRevisionBackfillMissingPaths(error: unknown): readonly string[];
    /** 回滚失败分流：该错误是否可降级为跳过 VFS 对账继续回滚。 */
    isVfsDegradable(error: unknown): boolean;
}
