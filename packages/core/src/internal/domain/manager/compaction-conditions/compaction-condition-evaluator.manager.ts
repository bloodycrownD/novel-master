/**
 * 压缩条件评估器：按持久化的压缩条件判断这一步要不要压缩，并给出隐藏消息的起始深度。
 * 条件经 compactionConditionsStore 行读，占用读数经 sessionUsageManager 行（与界面占用同一份计算）。
 * 消费方是 agent-turn（每步评估一次）与手动压缩（读起始深度）。
 *
 * @module domain/manager/compaction-conditions/compaction-condition-evaluator
 */

import type { CompactionEvaluationContext } from "@/internal/domain/model/compaction-conditions/compaction-condition-trigger.js";
import { DEFAULT_HIDE_START_DEPTH } from "@/api/model/compaction-conditions/compaction-conditions.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { CoreContainer } from "@/api/registry/core-container.js";

/** estimated 档读数可能低估：阈值打到 measured 档的 85%，让压缩更早触发。 */
const DEFAULT_ESTIMATED_SAFETY_FACTOR = 0.85;

export class CompactionConditionEvaluator {
    private get store() { return CoreContainer.get("compactionConditionsStore"); }
    private get sessionUsageManager() { return CoreContainer.get("sessionUsageManager"); }

    /**
     * 评估持久化的压缩条件：token 占比与可见条数任一命中即触发；未配置或未启用不触发。
     * 占用读数与弹窗占用行、指标条出自同一份计算；请求内容取评估上下文的 request
     * （本轮实际要发的逻辑请求，含 tools 段时与 API 口径可比）。
     */
    // nm-style: keep-public — 评估要读条件存储与用量两个管理器行，是压缩条件域自己的判断，不并进调用方；agent-turn 每步经登记表行调它。
    async shouldRequestCompaction(evaluation: CompactionEvaluationContext): Promise<Result<boolean, AppError>> {
        const conditions = await this.store.getConditions();
        if (!conditions.ok) return Result.err(conditions.error);
        const config = conditions.value;
        // nm-style: keep-branch — 未配置或未启用就不触发，一行守卫提前返回。
        if (config == null || !config.enabled) {
            return Result.ok(false);
        }
        if (config.tokenRatio != null) {
            const usage = await this.sessionUsageManager.contextUsage(evaluation.sessionId, evaluation.request, evaluation.model);
            if (!usage.ok) return Result.err(usage.error);
            const { tokenCount, contextWindow, source } = usage.value;
            const safetyFactor = source === "estimated" ? DEFAULT_ESTIMATED_SAFETY_FACTOR : 1;
            // 模型没设上下文窗口时读不出占比，不按 0 算（否则等于必定触发）。
            // nm-style: keep-branch — 窗口未知不触发，一行守卫提前返回。
            if (contextWindow == null) {
                return Result.ok(false);
            }
            if (tokenCount > Math.floor(contextWindow * config.tokenRatio * safetyFactor)) return Result.ok(true);
        }
        if (config.visibleFloor != null) {
            // 可见条数由 agent-turn 在本 step 开头读过一次并透传进来，这里不再发第二次全会话读。
            return Result.ok(evaluation.visibleMessageCount > config.visibleFloor);
        }
        return Result.ok(false);
    }

    /** 当前配置的隐藏起始深度；未配置或无文档时回落 DEFAULT_HIDE_START_DEPTH。 */
    async getHideStartDepth(): Promise<Result<number, AppError>> {
        const conditions = await this.store.getConditions();
        if (!conditions.ok) return Result.err(conditions.error);
        return Result.ok(conditions.value?.hideStartDepth ?? DEFAULT_HIDE_START_DEPTH);
    }
}
