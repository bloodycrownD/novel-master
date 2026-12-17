/**
 * 压缩条件服务端口（`@novel-master/core/service/compaction-conditions`）：
 * 条件存取（store 逐字转调）+ 条件评估读口（内部持 evaluator，§4.1 新类 /
 * 裁决 F——`CompactionFactory.createEvaluator` 撤公开后评估组合装配收进服务类
 * 内部）。desktop `compactionConditions` 契约字段换型即本接口（§4.2）。
 *
 * @module service/compaction-conditions/port/conditions.service
 */

import type { CompactionConditions } from "@/api/model/compaction-conditions/compaction-conditions.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { AgentSession } from "@/internal/domain/manager/agent/chat-agent-session.manager.js";
import type { CompactionEvaluationContext } from "@/internal/domain/model/compaction-conditions/compaction-condition-trigger.js";

/** 压缩条件服务：条件读写 + OR 触发器评估 + hide 起始深度读口（R21 经它进核心）。 */
export type CompactionConditionsService = {
    /** 读失败与存量数据 schema 违约均走 `Result.err(AppError)`（`KKV_NOT_FOUND` 归一为 `null`）。 */
    getConditions(): Promise<Result<CompactionConditions | null, AppError>>;
    /** schema 违约与存储失败沿 `Result.err` 返回。 */
    setConditions(conditions: CompactionConditions): Promise<Result<void, AppError>>;
    /** 评估持久化的压缩条件（OR 触发器），命中时由调用方直调 runCompaction。 */
    shouldRequestCompaction(session: AgentSession, evaluation: CompactionEvaluationContext): Promise<Result<boolean, AppError>>;
    /** 当前持久化配置的 hide-message 起始深度；未配置或无文档时回落 DEFAULT_HIDE_START_DEPTH。 */
    getHideStartDepth(): Promise<Result<number, AppError>>;
};
