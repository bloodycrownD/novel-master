/**
 * Compaction condition trigger port (OR semantics via composite).
 *
 * @module domain/model/compaction-conditions/compaction-condition-trigger
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { ChatMessageData } from "@/api/model/chat/message.js";
import type { AgentPromptLayout } from "@/api/model/prompt/agent-prompt-layout.js";
import type { PromptLlmInput, PromptRenderContext } from "@/api/model/prompt/prompt-render-context.js";
import type { LlmToolDefinition } from "@/internal/domain/model/llm/llm-protocol-types.js";
import type { SessionKkvService } from "@/internal/domain/repo/session-kkv/port/session-kkv.port.js";

interface CompactionConditionModelContext {
    readonly workspaceModelId: string;
    readonly savedModelId: string;
}

export interface CompactionEvaluationContext {
    /** 与展示共用的会话分桶键；runner 填入，禁止从 AgentSession 推断。 */
    readonly sessionId: string;
    readonly modelContext: CompactionConditionModelContext;
    readonly promptInput: PromptLlmInput;
    readonly layout: AgentPromptLayout;
    readonly ctx: PromptRenderContext;
    /**
   * 本次请求随提示词发出的 tools 定义（runner 填入）。
   *
   * 本地 token 计数把 tools 段折算进同一序列化串（见
   * `serializeToolsForTokenCount`），与 API 的 `promptTokens`（含 tools）
   * 口径可比；缺省则不数 tools（非 runner 调用方的降级路径）。
   */
    readonly tools?: readonly LlmToolDefinition[];
    /**
   * 会话 KKV（runner 填入）：token 读口用它取跨重启的 API 占用值。
   * 缺省时读口退化为纯进程内读（测试/非 runner 调用方）。
   */
    readonly sessionKkv?: SessionKkvService;
    /**
   * runner 本 step 已从 `AgentSession.list()` 拿到的可见消息条数。
   *
   * 有了它 {@link VisibleFloorTrigger} 直接复用，不再发第二次全会话读（RT-02）；
   * 缺省（非 runner 调用方 / 既有测试）回落到触发器自己 `session.list()`，
   * 因此这条对所有既有调用方与测试**零行为变化**。
   */
    readonly visibleMessageCount?: number;
}

/** 触发器消费的会话窄切片（原 domain/model/agent/agent-session.ts 端口删除后的本地结构化类型；实现方只用 `list()`）。 */
interface CompactionTriggerSession {
    list(): Promise<readonly ChatMessageData[]>;
}

/** Returns true when this trigger slice is satisfied. */
export interface CompactionConditionTrigger {
    shouldTrigger(session: CompactionTriggerSession, evaluation: CompactionEvaluationContext): Promise<Result<boolean, AppError>>;
}
