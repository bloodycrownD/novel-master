/**
 * Compaction service factories.
 *
 * @module service/compaction-conditions/compaction-factory
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import type { AgentSession } from "@/internal/domain/manager/agent/chat-agent-session.manager.js";
import { CompositeConditionTrigger } from "@/internal/domain/component/compaction-conditions/composite-trigger.js";
import { VisibleFloorTrigger } from "@/internal/domain/component/compaction-conditions/visible-floor.trigger.js";
import { TokenRatioConditionTrigger } from "@/internal/domain/manager/compaction-conditions/token-ratio-trigger.manager.js";
import type { CompactionConditionTrigger, CompactionEvaluationContext } from "@/internal/domain/model/compaction-conditions/compaction-condition-trigger.js";
import { DEFAULT_HIDE_START_DEPTH } from "@/internal/domain/model/compaction-conditions/compaction-conditions.js";
import type { TokenizerFamilyRegistry } from "@/internal/domain/repo/tokenizer/port/tokenizer-family-registry.port.js";
import { AppError } from "@/internal/errors/app-error.js";
import { Result } from "@/internal/errors/either.js";
import type { ProviderModelService } from "@/api/service/provider/port/provider-model.port.js";
import { PromptTokenUsage } from "@/api/service/tokenizer/impl/prompt-usage.service.js";
import { createKkvService } from "@/internal/bootstrap/kkv/create-kkv-service.js";
import { DefaultCompactionConditionsStore } from "@/internal/domain/repo/compaction-conditions/impl/compaction-conditions-store.repository.js";
import type { CompactionConditionsStore } from "@/internal/domain/repo/compaction-conditions/port/compaction-conditions-store.port.js";

/**
 * 评估持久化的压缩条件（OR 触发器），命中时由调用方直调 `runCompaction`。
 *
 * 同时暴露当前配置的 `hideStartDepth`，供执行器读取起始深度。
 */
export interface CompactionConditionEvaluator {
    /** True when enabled conditions match (token ratio and/or visible floor). */
    shouldRequestCompaction(session: AgentSession, evaluation: CompactionEvaluationContext): Promise<Result<boolean, AppError>>;
    /**
   * 当前持久化配置的 hide-message 起始深度；
   * 未配置或无文档时回落到 {@link DEFAULT_HIDE_START_DEPTH}。
   */
    getHideStartDepth(): Promise<Result<number, AppError>>;
}

interface CreateCompactionConditionEvaluatorDeps {
    readonly conditionsStore: CompactionConditionsStore;
    readonly tokenCounters: TokenizerFamilyRegistry;
    readonly providerModels: ProviderModelService;
}

export const CompactionFactory = {
    /** Creates {@link DefaultCompactionConditionsStore} on KKV module `nm-compaction-conditions`. */
    createConditionsStore(conn: TdbcConnection): CompactionConditionsStore {
        return new DefaultCompactionConditionsStore(createKkvService(conn));
    },

    /** Factory for compaction condition evaluation (OR triggers). */
    createEvaluator(deps: CreateCompactionConditionEvaluatorDeps): CompactionConditionEvaluator {
        return {
            async shouldRequestCompaction(session, evaluation) {
                const conditions = await deps.conditionsStore.getConditions();
                if (!conditions.ok) return Result.err(conditions.error);
                if (conditions.value == null || !conditions.value.enabled) {
                    return Result.ok(false);
                }
                const triggers: CompactionConditionTrigger[] = [];
                if (conditions.value.tokenRatio != null) {
                    const options = {
                        tokenRatio: conditions.value.tokenRatio,
                        resolveContextWindow: (evaluation: CompactionEvaluationContext) => deps.providerModels.getContextWindow(evaluation.modelContext.savedModelId),
                        // nm-style: keep-public — TokenRatioTriggerOptions 的注入回调属性：压缩触发器
                        // 不反向依赖 service（用量读口接线只能在 bootstrap 完成，domain-layer-direction
                        // 守卫拍板的注入形态），传值即目的，不是可内联的单点函数。
                        // 用量读口接线（压缩评估必传 tools 的约定与 preferEstimate 语义见触发器）；
                        // override 读失败收成 failed Outcome，触发器按「非 completed 不触发」收口。
                        resolvePromptUsage: async (evaluation: CompactionEvaluationContext) => {
                            const override = await deps.providerModels.getTokenCounterMode(evaluation.modelContext.savedModelId);
                            if (!override.ok) return { kind: "failed", error: override.error } as const;
                            return PromptTokenUsage.resolve(evaluation.sessionId, { layout: evaluation.layout, ctx: evaluation.ctx, savedModelId: evaluation.modelContext.savedModelId, registry: deps.tokenCounters, tokenizerOverride: override.value, ...(evaluation.tools != null ? { tools: evaluation.tools } : {}) }, { sessionKkv: evaluation.sessionKkv, preferEstimate: true });
                        },
                    };
                    triggers.push(new TokenRatioConditionTrigger(options));
                }
                if (conditions.value.visibleFloor != null) {
                    triggers.push(new VisibleFloorTrigger(conditions.value.visibleFloor));
                }
                if (triggers.length === 0) {
                    return Result.ok(false);
                }
                return new CompositeConditionTrigger(triggers).shouldTrigger(session, evaluation);
            },
            async getHideStartDepth() {
                const conditions = await deps.conditionsStore.getConditions();
                if (!conditions.ok) return Result.err(conditions.error);
                return Result.ok(conditions.value?.hideStartDepth ?? DEFAULT_HIDE_START_DEPTH);
            },
        };
    },
} as const;
