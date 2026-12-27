/**
 * 会话消息回滚服务的手机端端口：回滚失败分流查询 isVfsDegradable。
 * 实现住 `../impl/message-rollback.service.ts`。
 */

export interface MessageRollbackService {
    /** 回滚失败分流：该错误是否可降级为跳过 VFS 对账继续回滚。 */
    isVfsDegradable(error: unknown): boolean;
}
