/**
 * OR composite compaction condition trigger（触发器契约 + OR 组合，住服务实现旁）。
 *
 * 契约随异步成员归位：CompactionConditionTrigger / CompactionTriggerSession 原住
 * model/compaction-conditions/compaction-condition-trigger.ts（三个触发器另各持一份同形
 * 窄切片），repo-as-parameter 规则二判定纯逻辑层（model/component/api/model）类型上不许
 * 声明返回 Promise 的函数成员，而契约的消费方就是本目录的触发器类与
 * compaction-conditions 服务的装配——随实现同居 api/service/compaction-conditions/impl/
 * （服务端口旁；契约进 port/*.port.ts 会成「服务形态」声明，撞服务互调守卫与构造参数
 * 守卫③的 api/service 目录判）。manager 层的评估器契约（CompactionConditionEvaluator）
 * 落点不变。
 *
 * @module api/service/compaction-conditions/impl/composite-trigger
 */

import type { NovelMasterChatMessage } from "@/api/model/message/message.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { CompactionEvaluationContext } from "@/internal/domain/model/compaction-conditions/compaction-condition-trigger.js";

/** 触发器消费的会话窄切片（原 domain/model/agent/agent-session.ts 端口删除后的本地结构化类型；实现方只用 `list()`）。 */
export interface CompactionTriggerSession {
    list(): Promise<readonly NovelMasterChatMessage[]>;
}

/** Returns true when this trigger slice is satisfied. */
export interface CompactionConditionTrigger {
    shouldTrigger(session: CompactionTriggerSession, evaluation: CompactionEvaluationContext): Promise<Result<boolean, AppError>>;
}

/** Any child satisfied → trigger fires. */
export class CompositeConditionTrigger implements CompactionConditionTrigger {
    constructor(private readonly triggers: readonly CompactionConditionTrigger[]) {}

    async shouldTrigger(session: CompactionTriggerSession, evaluation: CompactionEvaluationContext): Promise<Result<boolean, AppError>> {
        for (const trigger of this.triggers) {
            const r = await trigger.shouldTrigger(session, evaluation);
            if (!r.ok) return r;
            if (r.value) {
                return Result.ok(true);
            }
        }
        return Result.ok(false);
    }
}
