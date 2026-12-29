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
import type { PromptRenderContext } from "@/api/model/prompt/prompt-render-context.js";
import type { LlmRequestContent } from "@/api/model/llm/index.js";
import type { Model } from "@/api/model/provider/model.js";

export interface CompactionEvaluationContext {
    /** 与展示共用的会话分桶键；runner 填入，禁止从 AgentSession 推断。 */
    readonly sessionId: string;
    /** 本 step 正在跑的模型（runner 填入）：占用读口按它取窗口、权重与账本基线。 */
    readonly model: Model;
    /**
     * 本 step 的请求内容（runner 填入）。它是**处理前**的版本：评估要先于压缩
     * 发生，而压缩会改消息，所以这里拿的是导出归一、思考内容剥离、孤儿工具结果
     * 归一之前的消息；实际发给服务商的那份比它略小（主要差不发送的思考块）。
     * 本地 token 计数把 tools 段一并计入，与 API 的 `promptTokens`（含 tools）口径可比。
     */
    readonly request: LlmRequestContent;
    readonly layout: AgentPromptLayout;
    readonly ctx: PromptRenderContext;
    /**
   * runner 本 step 已从 `AgentSession.list()` 拿到的可见消息条数。
   *
   * 有了它 {@link VisibleFloorTrigger} 直接复用，不再发第二次全会话读；
   * 缺省（非 runner 调用方 / 既有测试）回落到触发器自己 `session.list()`，
   * 因此这条对所有既有调用方与测试**零行为变化**。
   */
    readonly visibleMessageCount?: number;
}
