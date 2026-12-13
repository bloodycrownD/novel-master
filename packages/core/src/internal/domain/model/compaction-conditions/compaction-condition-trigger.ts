/**
 * 压缩评估入参（runner 填充的数据形状）。
 *
 * 触发器契约（CompactionConditionTrigger / CompactionTriggerSession）原住本文件，
 * repo-as-parameter 规则二判定纯逻辑层类型上不许声明返回 Promise 的函数成员，随实现
 * 迁 api/service/compaction-conditions/impl/composite-trigger.ts（服务端口旁）；
 * sessionKkv 成员随「仓储不当参数传」撤下入参，触发器经内部行 sessionKkv 自取。
 *
 * @module domain/model/compaction-conditions/compaction-condition-trigger
 */

import type { AgentPromptLayout } from "@/api/model/prompt/agent-prompt-layout.js";
import type { PromptLlmInput, PromptRenderContext } from "@/api/model/prompt/prompt-render-context.js";
import type { LlmToolDefinition } from "@/api/model/llm/index.js";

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
   * runner 本 step 已从 `AgentSession.list()` 拿到的可见消息条数。
   *
   * 有了它 {@link VisibleFloorTrigger} 直接复用，不再发第二次全会话读；
   * 缺省（非 runner 调用方 / 既有测试）回落到触发器自己 `session.list()`，
   * 因此这条对所有既有调用方与测试**零行为变化**。
   */
    readonly visibleMessageCount?: number;
}
