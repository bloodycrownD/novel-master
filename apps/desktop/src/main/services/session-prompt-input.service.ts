/**
 * Desktop 会话提示词输入组装壳（R7）：组装链单源在核心
 * `PromptService.buildSessionPromptInput`（R7 管理器：resolveForProject → 可见
 * 消息 → workplace 组装 → PromptAssemble.assemble → PromptBuilder.llmInput），
 * 本壳只保留 main 侧入口与 scope 形状。
 */
import { PromptService } from "@novel-master/core/service/prompt";

export interface SessionPromptScope {
    readonly projectId: string;
    readonly sessionId: string;
}

export const SessionPromptInputService = {
    /**
   * 会话提示词输入组装（R7 一行转调）：已知失败沿 `Result.err`；返回值含 null
   * （build 分段弃权，run 在途——弃权是数据不是错误，调用方判 null 保留旧标签，
   * error-matrix-final R3）。
   */
    buildAdapter(scope: SessionPromptScope) {
        return PromptService.buildSessionPromptInput({ projectId: scope.projectId, sessionId: scope.sessionId });
    },
} as const;
