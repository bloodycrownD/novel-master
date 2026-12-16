/**
 * Desktop 会话提示词输入组装壳（R7）：组装链单源在核心
 * `PromptService.buildSessionPromptInput`（R7 管理器：resolveForProject → 可见
 * 消息 → workplace 组装 → PromptAssemble.assemble → PromptBuilder.llmInput），
 * 本壳只保留 main 侧入口与 scope 形状。
 */
import type { AppError, Result } from "@novel-master/core/common";
import type { AgentDefinition } from "@novel-master/core/model/agent";
import type { AgentPromptLayout, PromptLlmInput, PromptRenderContext } from "@novel-master/core/model/prompt";
import { CoreServices } from "@novel-master/core/registry";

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

export const SessionPromptInputService = {
    /**
   * 会话提示词输入组装（R7 一行转调）：已知失败沿 `Result.err`；返回值含 null
   * （build 分段弃权，run 在途——弃权是数据不是错误，调用方判 null 保留旧标签，
   * error-matrix-final R3）。返回注解与 mobile port 同款（core 产物类型不出厂，
   * 显式别名承载，声明发射可命名）。
   */
    // nm-style: keep-public — desktop 侧 R7 适配面（scope 形状映射 + core 产物类型不出厂的边界别名），T-CA5 测试块 9 处直引锁定本面（session-prompt-input.service.test.ts）；删成员 = 删测试主语。
    buildAdapter(scope: SessionPromptScope): Promise<Result<SessionPromptInputBundle | null, AppError>> {
        return CoreServices.get("promptService").buildSessionPromptInput({ projectId: scope.projectId, sessionId: scope.sessionId });
    },
} as const;
