/**
 * 压缩条件评估器能力契约（被注入消费的接口，实现由装配侧提供）。
 *
 * 签名只依赖 model 层的 `CompactionEvaluationContext`，不依赖 manager 类；本接口的消费方是
 * agent-runner（manager）与 run-agent-turn（service），无更低层消费方。
 * 评估器本体装配在 CompactionFactory.createEvaluator（bootstrap，批次 2 搬 api/factory）。
 *
 * @module domain/manager/compaction-conditions/compaction-condition-evaluator
 */

import type { CompactionEvaluationContext } from "@/internal/domain/model/compaction-conditions/compaction-condition-trigger.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";

/**
 * 评估持久化的压缩条件（OR 触发器），命中时由调用方直调 `runCompaction`。
 *
 * 同时暴露当前配置的 `hideStartDepth`，供执行器读取起始深度。
 */
export interface CompactionConditionEvaluator {
    /** True when enabled conditions match (token ratio and/or visible floor). */
    shouldRequestCompaction(evaluation: CompactionEvaluationContext): Promise<Result<boolean, AppError>>;
    /**
   * 当前持久化配置的 hide-message 起始深度；
   * 未配置或无文档时回落到 DEFAULT_HIDE_START_DEPTH（model/compaction-conditions）。
   */
    getHideStartDepth(): Promise<Result<number, AppError>>;
}
