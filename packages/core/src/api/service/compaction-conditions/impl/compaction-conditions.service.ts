/**
 * 压缩条件服务实现（§4.1 新类 / 裁决 F）：条件存取逐字转调 store，条件评估
 * （OR 触发器组合 + hide 起始深度）在类方法内自持（实例结构兼容
 * CompactionConditionEvaluator，agent-runner 装配直用本实例）。
 *
 * 跨域读口在类内私有方法消费（api/service 跨域互引为零；与 TokenRatioTriggerOptions
 * 的「压缩触发器不反向依赖 service」同款裁决）：provider 上下文窗口读口与
 * token 用量读口的**具体接线**（含 override 解析与 PromptTokenUsage.resolve
 * 参数组装）住本类（原 `CompactionFactory.createConditionsStore` 装配点随工厂
 * 退役搬入，经登记表行间取）。
 *
 * @module api/service/compaction-conditions/impl/compaction-conditions.service
 */

import { CompositeConditionTrigger } from "@/internal/domain/component/compaction-conditions/composite-trigger.js";
import { VisibleFloorTrigger } from "@/internal/domain/component/compaction-conditions/visible-floor.trigger.js";
import { TokenRatioConditionTrigger } from "@/internal/domain/manager/compaction-conditions/token-ratio-trigger.manager.js";
import type { ProviderModelManager } from "@/internal/domain/manager/provider/provider-model.manager.js";
import type { CompactionConditionTrigger, CompactionEvaluationContext } from "@/internal/domain/model/compaction-conditions/compaction-condition-trigger.js";
import type { CompactionConditions } from "@/api/model/compaction-conditions/compaction-conditions.js";
import { DEFAULT_HIDE_START_DEPTH } from "@/api/model/compaction-conditions/compaction-conditions.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import type { ResolvedPromptTokens } from "@/internal/domain/model/tokenizer/resolved-prompt-tokens.js";
import { Result } from "@/api/common/errors/either.js";
import { CoreInternal } from "@/api/registry/core-internal.js";
import type { AgentSession } from "@/internal/domain/manager/agent/chat-agent-session.manager.js";
import type { CompactionConditionsService } from "../port/conditions.service.port.js";

/**
 * 压缩条件服务实现：store 逐字转调 + 评估组合在类方法内自持（组合装配在服务类内完成）。
 *
 * 依赖构造参数改取值属性：store 按 kkv 行现造；跨域读口（api/service 跨域互引为零；
 * 与 TokenRatioTriggerOptions 的「压缩触发器不反向依赖 service」同款裁决）在
 * shouldRequestCompaction 的触发器注入回调内消费——provider 上下文窗口读口与 token
 * 用量读口的**具体接线**（含 override 解析与 PromptTokenUsage.resolve 参数组装）
 * 住本类（原 `CompactionFactory.createConditionsStore` 装配点随工厂退役搬入，
 * 经 providerModels / promptTokenUsage / tokenizerFamilyRegistry 行间取）。
 */
export class DefaultCompactionConditionsService implements CompactionConditionsService {
    /** 条件存储收进内部行 `compactionConditionsStore`（服务层不碰存储守卫：api/service 零仓储触碰；行体装配语义不变）。 */
    private get store() { return CoreInternal.get("compactionConditionsStore"); }

    // nm-style: keep-local — 跨域读口改打管理器行（服务层边界守卫④清偿：providerModels 行是服务形态，providerModelManager 行是管理器形态，getContextWindow / getTokenCounterMode 签名一致，2026-12-12）。
    private get providerModels(): ProviderModelManager { return CoreInternal.get("providerModelManager"); }

    getConditions(): Promise<Result<CompactionConditions | null, AppError>> {
        return this.store.getConditions();
    }

    setConditions(conditions: CompactionConditions): Promise<void> {
        return this.store.setConditions(conditions);
    }

    // nm-style: keep-public — 端口成员：生产调用方是 agent-runner 管理器经注入端口与 mobile runtime 条目，评估组合（触发器按当次 conditions 动态装配）在本方法体内自持，不是可内联的单点转调。
    async shouldRequestCompaction(session: AgentSession, evaluation: CompactionEvaluationContext): Promise<Result<boolean, AppError>> {
        const conditions = await this.store.getConditions();
        if (!conditions.ok) return Result.err(conditions.error);
        if (conditions.value == null || !conditions.value.enabled) {
            return Result.ok(false);
        }
        const triggers: CompactionConditionTrigger[] = [];
        if (conditions.value.tokenRatio != null) {
            const options = {
                tokenRatio: conditions.value.tokenRatio,
                // nm-style: keep-public — TokenRatioTriggerOptions 的注入回调属性：压缩触发器
                // 不反向依赖 service（读口接线住本服务类，domain-layer-direction 守卫约束的
                // 注入形态），传值即目的，不是可内联的单点函数。
                resolveContextWindow: (evaluation: CompactionEvaluationContext) => this.providerModels.getContextWindow(evaluation.modelContext.savedModelId),
                // nm-style: keep-public — 同上：TokenRatioTriggerOptions 注入回调属性（压缩
                // 触发器不反向依赖 service 的注入形态），传值即目的，不是可内联的单点函数。
                // 用量读口接线（压缩评估必传 tools 的约定与 preferEstimate 语义见触发器）；
                // override 读失败收成 failed Outcome，触发器按「非 completed 不触发」收口。
                resolvePromptUsage: async (evaluation: CompactionEvaluationContext): Promise<Outcome<ResolvedPromptTokens>> => {
                    const override = await this.providerModels.getTokenCounterMode(evaluation.modelContext.savedModelId);
                    if (!override.ok) return { kind: "failed", error: override.error } as const;
                    return CoreInternal.get("promptTokenUsage").resolve(evaluation.sessionId, { layout: evaluation.layout, ctx: evaluation.ctx, savedModelId: evaluation.modelContext.savedModelId, registry: CoreInternal.get("tokenizerFamilyRegistry"), tokenizerOverride: override.value, ...(evaluation.tools != null ? { tools: evaluation.tools } : {}) }, { sessionKkv: evaluation.sessionKkv, preferEstimate: true });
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
    }

    async getHideStartDepth(): Promise<Result<number, AppError>> {
        const conditions = await this.store.getConditions();
        if (!conditions.ok) return Result.err(conditions.error);
        return Result.ok(conditions.value?.hideStartDepth ?? DEFAULT_HIDE_START_DEPTH);
    }
}
