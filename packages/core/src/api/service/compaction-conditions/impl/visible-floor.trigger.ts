/**
 * Visible-floor compaction condition (count > floor).
 *
 * 归位记录（repo-as-parameter 账本归位，2026-12-13）：随 TokenRatioConditionTrigger 从
 * component/compaction-conditions 迁入 api/service/compaction-conditions/impl/——规则二
 * 补牙判定纯逻辑层类型上不许声明返回 Promise 的函数成员而是数据访问；
 * 与契约（CompactionConditionTrigger，
 * 住同目录 composite-trigger.ts）同居服务实现旁。类名、构造与成员逐字不变。
 *
 * @module api/service/compaction-conditions/impl/visible-floor.trigger
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { CompactionEvaluationContext } from "@/internal/domain/model/compaction-conditions/compaction-condition-trigger.js";
import type { CompactionConditionTrigger } from "./composite-trigger.js";

/** Fires when visible message count strictly exceeds visibleFloor. */
export class VisibleFloorTrigger implements CompactionConditionTrigger {
    constructor(private readonly visibleFloor: number) {}

    async shouldTrigger(evaluation: CompactionEvaluationContext): Promise<Result<boolean, AppError>> {
        // 可见条数由 runner 在本 step 开头读过一次并透传进来，这里不再发第二次全会话读。
        const visibleCount = evaluation.visibleMessageCount;
        return Result.ok(visibleCount > this.visibleFloor);
    }
}
