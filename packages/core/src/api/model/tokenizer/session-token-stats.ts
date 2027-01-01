/**
 * 会话 token 读口统计（指标条读数形状，`@novel-master/core/model/tokenizer`
 * 出口）：`PromptUsageManager.estimateSession` 的读数形状——desktop
 * chat-prompt-tokens `CountResult` 与 mobile `TokenLabelResult` 的合并单源。
 * 由占用、会话当前模型与估算权重三样构造；来源档位与上下文窗口如实标注，
 * 估算权重随读数带出（两端流式指标条的增量估算用同一份权重），消费侧自行加工标签。
 *
 * @module api/model/tokenizer/session-token-stats
 */

import type { TokenEstimateRates } from "@/api/common/token-estimate/token-feature-buckets.js";
import type { ContextUsage } from "@/internal/domain/model/chat/usage-stats.js";
import type { Model } from "@/api/model/provider/model.js";

/** 会话 token 读口统计。 */
export class SessionTokenStats {
    /** token 读数（measured 档 = 基线真值 + 增量估算；estimated 档 = 整体估算）。 */
    readonly tokenCount: number;
    /** 模型上下文窗口（取自会话当前模型的设置）。 */
    readonly contextWindow: number;
    readonly source: ContextUsage["source"];
    /** 本轮读数针对的模型（`ModelManager.queryBySession` 解析结果；会话没配模型时读口直接报错）。 */
    readonly savedModelId: string;
    /** 本轮估算用的九桶权重（模型累加器解出，没学过即 gpt 起点权重）。 */
    readonly rates: TokenEstimateRates;

    constructor(usage: ContextUsage, model: Model, rates: TokenEstimateRates) {
        this.tokenCount = usage.tokenCount;
        this.contextWindow = usage.contextWindow;
        this.source = usage.source;
        this.savedModelId = model.id;
        this.rates = rates;
    }
}
