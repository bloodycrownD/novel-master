/**
 * Compaction conditions KKV store port 契约本体
 * （service/compaction-conditions/compaction-conditions-store.port 只保留既有导入路径）。
 *
 * @module domain/repo/compaction-conditions/compaction-conditions-store.port
 */

import type { CompactionConditions } from "@/api/model/compaction-conditions/compaction-conditions.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";

export interface CompactionConditionsStore {
    /** 读失败与存量数据 schema 违约均走 `Result.err(AppError)`（`KKV_NOT_FOUND` 归一为 `null`）。 */
    getConditions(): Promise<Result<CompactionConditions | null, AppError>>;
    /** 写路径 schema 违约与存储失败走 `Result.err(AppError)`。 */
    setConditions(conditions: CompactionConditions): Promise<Result<void, AppError>>;
}
