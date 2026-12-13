/**
 * 压缩条件服务实现（§4.1 新类 / 裁决 F）：条件存取逐字转调 store，条件评估
 * （OR 触发器组合 + hide 起始深度）在类方法内自持（实例结构兼容
 * CompactionConditionEvaluator，agent-runner 装配直用本实例）。
 *
 * 触发器装配按当次 conditions 现造（TokenRatioConditionTrigger / VisibleFloorTrigger
 * 是 component/compaction-conditions 零件，按调用数据现造不算违规）：压缩读口的
 * **具体接线**（providerModels / promptTokenUsage 行间取；家族注册中心直用
 * TokenizerRegistry 登记表常量，行 tokenizerFamilyRegistry 已退役）
 * 住触发器本体，本类只按 conditions 值组装触发器清单。
 *
 * @module api/service/compaction-conditions/impl/compaction-conditions.service
 */

import { CompositeConditionTrigger } from "@/internal/domain/component/compaction-conditions/composite-trigger.js";
import { VisibleFloorTrigger } from "@/internal/domain/component/compaction-conditions/visible-floor.trigger.js";
import { TokenRatioConditionTrigger } from "@/internal/domain/component/compaction-conditions/token-ratio-trigger.js";
import type { CompactionConditionTrigger, CompactionEvaluationContext } from "@/internal/domain/model/compaction-conditions/compaction-condition-trigger.js";
import type { CompactionConditions } from "@/api/model/compaction-conditions/compaction-conditions.js";
import { DEFAULT_HIDE_START_DEPTH } from "@/api/model/compaction-conditions/compaction-conditions.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { CoreInternal } from "@/api/registry/core-internal.js";
import type { AgentSession } from "@/internal/domain/manager/agent/chat-agent-session.manager.js";
import type { CompactionConditionsService } from "../port/conditions.service.port.js";

/**
 * 压缩条件服务实现：store 逐字转调 + 评估组合在类方法内自持（组合装配在服务类内完成）。
 *
 * 依赖构造参数改取值属性：store 收进内部行 compactionConditionsStore；触发器按当次
 * conditions 现造（构造参数整改：TokenRatioConditionTrigger 已归位
 * component/compaction-conditions，读口接线住触发器本体，本类不再中转读口）。
 */
export class DefaultCompactionConditionsService implements CompactionConditionsService {
    /** 条件存储收进内部行 `compactionConditionsStore`（服务层不碰存储守卫：api/service 零仓储触碰；行体装配语义不变）。 */
    private get store() { return CoreInternal.get("compactionConditionsStore"); }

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
            // 触发器的读口接线已收进触发器本体（providerModels / promptTokenUsage
            // 经登记表行间取；家族注册中心直用 TokenizerRegistry 常量——对象装配拍板②），构造 options 只剩
            // 两个配置值；原注入的两个 resolve 回调随读口接线归位删除（触发器不再消费）。
            triggers.push(new TokenRatioConditionTrigger({ tokenRatio: conditions.value.tokenRatio }));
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
