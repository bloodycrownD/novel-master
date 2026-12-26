/**
 * 会话 token 读口统计（指标条读数形状，`@novel-master/core/model/tokenizer`
 * 出口）：`PromptUsageManager.estimateSession` 的读数形状——desktop
 * chat-prompt-tokens `CountResult` 与 mobile `TokenLabelResult` 的合并单源。
 * 来源档位与上下文窗口如实标注，估算权重随读数带出（两端流式指标条的
 * 增量估算用同一份权重），消费侧自行加工标签。
 *
 * @module api/model/tokenizer/session-token-stats
 */

import type { TokenEstimateRates } from "@/api/common/token-estimate/token-feature-buckets.js";
import type { ContextUsageSource } from "@/internal/domain/model/chat/usage-stats.js";

/** 会话 token 读口统计（null = build 分段弃权，run 在途——沿 `Result.ok(null)` 到达）。 */
export interface SessionTokenStats {
    /** token 读数（provider 档 = 基线真值 + 增量估算；heuristic 档 = 整体估算）。 */
    readonly tokenCount: number;
    /** 模型上下文窗口；没有模型或未设置为 undefined。 */
    readonly contextWindow: number | undefined;
    readonly source: ContextUsageSource;
    /**
   * 本轮读数针对的模型身份（`definition.model ?? session.agentConfig.modelId`
   * 解析链产物；无模型兜底路径恒 undefined）。
   */
    readonly savedModelId: string | undefined;
    /** 本轮估算用的九桶权重（模型累加器解出，没学过即 gpt 起点权重；无模型同起点）。 */
    readonly rates: TokenEstimateRates;
}
