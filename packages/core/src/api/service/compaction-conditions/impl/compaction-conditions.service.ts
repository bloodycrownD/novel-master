/**
 * 压缩条件服务实现（§4.1 新类 / 裁决 F）：条件存取逐字转调 store，条件评估
 * （OR 触发器组合 + hide 起始深度）在类内构造持有——`CompactionFactory`
 * 的 `createEvaluator` 公开出口随本类落地退役，评估组合装配收进服务类内部。
 *
 * 跨域读口经注入回调消费（api/service 跨域互引为零；与 TokenRatioTriggerOptions
 * 的「压缩触发器不反向依赖 service」同款裁决）：provider 上下文窗口读口与
 * token 用量读口的**具体接线**（含 override 解析与 PromptTokenUsage.resolve
 * 参数组装）在 `CompactionFactory.createConditionsStore`（装配点）完成。
 *
 * @module api/service/compaction-conditions/impl/compaction-conditions.service
 */

import { CompositeConditionTrigger } from "@/internal/domain/component/compaction-conditions/composite-trigger.js";
import { VisibleFloorTrigger } from "@/internal/domain/component/compaction-conditions/visible-floor.trigger.js";
import { TokenRatioConditionTrigger } from "@/internal/domain/manager/compaction-conditions/token-ratio-trigger.manager.js";
import type { CompactionConditionTrigger, CompactionEvaluationContext } from "@/internal/domain/model/compaction-conditions/compaction-condition-trigger.js";
import type { CompactionConditions } from "@/api/model/compaction-conditions/compaction-conditions.js";
import { DEFAULT_HIDE_START_DEPTH } from "@/api/model/compaction-conditions/compaction-conditions.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import type { ResolvedPromptTokens } from "@/internal/domain/model/tokenizer/resolved-prompt-tokens.js";
import { Result } from "@/api/common/errors/either.js";
import type { CompactionConditionsStore } from "@/internal/domain/repo/compaction-conditions/port/compaction-conditions-store.port.js";
import type { CompactionConditionEvaluator } from "@/internal/domain/manager/compaction-conditions/compaction-condition-evaluator.manager.js";
import type { AgentSession } from "@/internal/domain/manager/agent/chat-agent-session.manager.js";
import type { CompactionConditionsService } from "../port/conditions.service.port.js";

/** 压缩条件服务实现：store 逐字转调 + evaluator 类内组装（组合装配在服务类内完成）。 */
export class DefaultCompactionConditionsService implements CompactionConditionsService {
    // nm-style: keep-local — evaluator 是评估读口的组装产物（按当次 conditions 动态装触发器），服务实例结构兼容 CompactionConditionEvaluator 供 agent-runner 装配消费。
    private readonly evaluator: CompactionConditionEvaluator;

    constructor(private readonly store: CompactionConditionsStore, resolveContextWindow: (evaluation: CompactionEvaluationContext) => Promise<Result<number | null, AppError>>, resolvePromptUsage: (evaluation: CompactionEvaluationContext) => Promise<Outcome<ResolvedPromptTokens>>) {
        this.evaluator = {
            async shouldRequestCompaction(session, evaluation) {
                const conditions = await store.getConditions();
                if (!conditions.ok) return Result.err(conditions.error);
                if (conditions.value == null || !conditions.value.enabled) {
                    return Result.ok(false);
                }
                const triggers: CompactionConditionTrigger[] = [];
                if (conditions.value.tokenRatio != null) {
                    const options = {
                        tokenRatio: conditions.value.tokenRatio,
                        resolveContextWindow: (evaluation: CompactionEvaluationContext) => resolveContextWindow(evaluation),
                        // nm-style: keep-public — TokenRatioTriggerOptions 的注入回调属性：压缩触发器
                        // 不反向依赖 service（用量读口接线只能在 bootstrap 完成，domain-layer-direction
                        // 守卫约束的注入形态），传值即目的，不是可内联的单点函数。
                        // 用量读口接线（压缩评估必传 tools 的约定与 preferEstimate 语义见触发器）；
                        // override 读失败收成 failed Outcome，触发器按「非 completed 不触发」收口。
                        resolvePromptUsage: (evaluation: CompactionEvaluationContext) => resolvePromptUsage(evaluation),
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
                const conditions = await store.getConditions();
                if (!conditions.ok) return Result.err(conditions.error);
                return Result.ok(conditions.value?.hideStartDepth ?? DEFAULT_HIDE_START_DEPTH);
            },
        };
    }

    getConditions(): Promise<Result<CompactionConditions | null, AppError>> {
        return this.store.getConditions();
    }

    setConditions(conditions: CompactionConditions): Promise<void> {
        return this.store.setConditions(conditions);
    }

    shouldRequestCompaction(session: AgentSession, evaluation: CompactionEvaluationContext): Promise<Result<boolean, AppError>> {
        return this.evaluator.shouldRequestCompaction(session, evaluation);
    }

    getHideStartDepth(): Promise<Result<number, AppError>> {
        return this.evaluator.getHideStartDepth();
    }
}
