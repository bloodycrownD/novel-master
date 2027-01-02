/**
 * 压缩条件服务端口（`@novel-master/core/service/compaction-conditions`）：
 * 条件存取（store 逐字转调），供应用层读写压缩条件设置。运行期的条件评估住管理器
 * CompactionConditionEvaluator，不在本端口上。
 *
 * @module service/compaction-conditions/port/conditions.service
 */

import type { CompactionConditions } from "@/api/model/compaction-conditions/compaction-conditions.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";

/** 压缩条件服务：条件读写。 */
export type CompactionConditionsService = {
    /** 读失败与存量数据 schema 违约均走 `Result.err(AppError)`（`KKV_NOT_FOUND` 归一为 `null`）。 */
    getConditions(): Promise<Result<CompactionConditions | null, AppError>>;
    /** schema 违约与存储失败沿 `Result.err` 返回。 */
    setConditions(conditions: CompactionConditions): Promise<Result<void, AppError>>;
};
