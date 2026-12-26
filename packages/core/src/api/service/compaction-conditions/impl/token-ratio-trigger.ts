/**
 * Token-ratio compaction condition。
 *
 * 读数经 sessionUsageManager 行间取（`SessionUsageManager.contextUsage`——
 * 与弹窗占用行、指标条出自同一份计算）；请求视图取评估上下文的
 * `promptInput + tools`（本轮实际要发的逻辑请求，含 tools 段时与 API 口径
 * 可比）。安全系数只认来源档位：`heuristic` 档读数可能低估，阈值乘一个
 * < 1 的系数让压缩更早触发；`provider` 档是服务商真值基线，不打折。
 *
 * @module api/service/compaction-conditions/impl/token-ratio-trigger
 */

import { TokenFeatureBuckets } from "@/api/common/token-estimate/token-feature-buckets.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { SessionUsageManager } from "@/internal/domain/manager/usage/session-usage.manager.js";
import type { CompactionEvaluationContext } from "@/internal/domain/model/compaction-conditions/compaction-condition-trigger.js";
import type { CompactionConditionTrigger, CompactionTriggerSession } from "./composite-trigger.js";

export interface TokenRatioTriggerOptions {
    readonly tokenRatio: number;
    /**
   * heuristic 档的保守系数（< 1）：阈值乘它让压缩比真值读数更早发生。
   * 默认 {@link DEFAULT_HEURISTIC_SAFETY_FACTOR}。
   */
    readonly heuristicSafetyFactor?: number;
}

/**
 * heuristic 档的默认保守系数：阈值打到 provider 档的 85%，
 * 留出 15% 的缓冲吸收估算误差。
 */
const DEFAULT_HEURISTIC_SAFETY_FACTOR = 0.85;

/** Fires when full prompt tokens exceed `floor(contextWindow * tokenRatio)`. */
export class TokenRatioConditionTrigger implements CompactionConditionTrigger {
    /** 会话累计读口（内部行 sessionUsageManager；占用读数的唯一来源）。 */
    private get sessionUsageManager(): SessionUsageManager { return CoreContainer.get("sessionUsageManager"); }

    constructor(private readonly options: TokenRatioTriggerOptions) {}

    async shouldTrigger(_session: CompactionTriggerSession, evaluation: CompactionEvaluationContext): Promise<Result<boolean, AppError>> {
        const usage = await this.sessionUsageManager.contextUsage(evaluation.sessionId, evaluation.modelContext.savedModelId, TokenFeatureBuckets.requestView({ system: evaluation.promptInput.system, history: evaluation.promptInput.messages, tools: evaluation.tools }));
        if (!usage.ok) {
            return Result.err(usage.error);
        }
        const { tokenCount, contextWindow, source } = usage.value;
        if (contextWindow != null) {
            const safetyFactor = source === "heuristic" ? this.options.heuristicSafetyFactor ?? DEFAULT_HEURISTIC_SAFETY_FACTOR : 1;
            const effective = Math.floor(contextWindow * this.options.tokenRatio * safetyFactor);
            return Result.ok(tokenCount > effective);
        }
        // 没有模型或未设置上下文窗口：比例阈值无从算起，不触发。
        return Result.ok(false);
    }
}
