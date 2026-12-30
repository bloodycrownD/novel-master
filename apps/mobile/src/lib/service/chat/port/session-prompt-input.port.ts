/**
 * 会话提示词输入组装服务的端口：可见会话消息 + worktree/VFS 上下文 → 当前
 * Agent 的 LLM 输入（real prompt / token count 共用）。实现住
 * `../impl/session-prompt-input.service.ts`。
 */
import type {SessionScope} from '@novel-master/core/model/session';
import type {SessionPromptInputBundle} from '@novel-master/core/model/chat';
export type {SessionPromptInputBundle};
import type {Result, AppError} from '@novel-master/core/common';

export interface SessionPromptInputService {
    /** 可见会话消息 + worktree/VFS 上下文 → 当前 Agent 的 LLM 输入。
     *
     * 失败通道（错误通道迁移四期）：组装/prepare 的已知失败沿 `Result.err` 接力给调用方；
     * 分段弃权（run 在途）返回 `Result.ok(null)`——弃权是数据不是错误，调用方 chip 读口
     * 判 null 收成空串哨兵，判定不变（error-matrix-final R3：异常哨兵退役）。
     */
    build(scope: SessionScope): Promise<Result<SessionPromptInputBundle | null, AppError>>;
}
