/**
 * Visible-floor compaction condition (count > floor).
 *
 * 归位记录（repo-as-parameter 账本归位，2026-12-13）：随 TokenRatioConditionTrigger 从
 * component/compaction-conditions 迁入 api/service/compaction-conditions/impl/——规则二
 * 补牙判定纯逻辑层类型上不许声明返回 Promise 的函数成员（会话窄切片 `list()` 是），
 * 本触发器的回落读口（session.list()）是数据访问，与契约（CompactionConditionTrigger，
 * 住同目录 composite-trigger.ts）同居服务实现旁。类名、构造与成员逐字不变。
 *
 * @module api/service/compaction-conditions/impl/visible-floor.trigger
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { CompactionEvaluationContext } from "@/internal/domain/model/compaction-conditions/compaction-condition-trigger.js";
import type { CompactionConditionTrigger, CompactionTriggerSession } from "./composite-trigger.js";

/** Fires when visible message count strictly exceeds visibleFloor. */
export class VisibleFloorTrigger implements CompactionConditionTrigger {
    constructor(private readonly visibleFloor: number) {}

    async shouldTrigger(session: CompactionTriggerSession, evaluation: CompactionEvaluationContext): Promise<Result<boolean, AppError>> {
        // runner 已在本 step 开头 list() 过一次（visible.length），透传进来复用即可，
        // 不必再发第二次全会话读。缺省时回落到自己 list()，保持旧行为。
        const visibleCount = evaluation.visibleMessageCount ?? (await session.list()).length;
        return Result.ok(visibleCount > this.visibleFloor);
    }
}
