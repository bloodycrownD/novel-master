/**
 * 会话提示词输入组装服务的端口：可见会话消息 + worktree/VFS 上下文 → 当前
 * Agent 的 LLM 输入（real prompt / token count 共用）。实现住
 * `../impl/session-prompt-input.service.ts`。
 */
import type {AgentDefinition} from '@novel-master/core/model/agent';
import type {AgentPromptLayout, PromptLlmInput, PromptRenderContext} from '@novel-master/core/model/prompt';
import type {Result, AppError} from '@novel-master/core/common';

export interface SessionPromptScope {
    readonly projectId: string;
    readonly sessionId: string;
}

/** 组装产物（与核心 `SessionPromptInputBundle` 同形；类型随核心 internal 管理器，不直接出厂）。 */
export interface SessionPromptInputBundle {
    readonly definition: AgentDefinition;
    readonly layout: AgentPromptLayout;
    readonly ctx: PromptRenderContext;
    readonly input: PromptLlmInput;
}

export interface SessionPromptInputService {
    /** 可见会话消息 + worktree/VFS 上下文 → 当前 Agent 的 LLM 输入。
     *
     * 失败通道（错误通道迁移四期）：组装/prepare 的已知失败沿 `Result.err` 接力给调用方；
     * 分段弃权（run 在途）返回 `Result.ok(null)`——弃权是数据不是错误，调用方 chip 读口
     * 判 null 收成空串哨兵，判定不变（error-matrix-final R3：异常哨兵退役）。
     */
    build(scope: SessionPromptScope): Promise<Result<SessionPromptInputBundle | null, AppError>>;
}
