/**
 * OR composite compaction condition trigger.
 *
 * @module domain/component/compaction-conditions/composite-trigger
 */

import type { ChatMessageData } from "@/api/model/chat/message.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import type { CompactionEvaluationContext, CompactionConditionTrigger } from "../../model/compaction-conditions/compaction-condition-trigger.js";

/** 本组件透传会话用的窄切片（原 domain/model/agent/agent-session.ts 端口删除后的本地结构化类型）。 */
interface CompositeTriggerSession {
    list(): Promise<readonly ChatMessageData[]>;
}

/** Any child satisfied → trigger fires. */
export class CompositeConditionTrigger implements CompactionConditionTrigger {
    constructor(private readonly triggers: readonly CompactionConditionTrigger[]) {}

    async shouldTrigger(session: CompositeTriggerSession, evaluation: CompactionEvaluationContext): Promise<Result<boolean, AppError>> {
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
