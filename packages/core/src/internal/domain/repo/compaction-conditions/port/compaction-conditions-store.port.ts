/**
 * Compaction conditions KKV store port 契约本体
 * （service/compaction-conditions/compaction-conditions-store.port 只保留既有导入路径）。
 *
 * @module domain/manager/compaction-conditions/compaction-conditions-store.port
 */

import type { CompactionConditions } from "@/internal/domain/model/compaction-conditions/compaction-conditions.js";
import type { AppError } from "@/internal/errors/app-error.js";
import type { Result } from "@/internal/errors/either.js";

export interface CompactionConditionsStore {
    /** 读失败与存量数据 schema 违约均走 `Result.err(AppError)`（`KKV_NOT_FOUND` 归一为 `null`）。 */
    getConditions(): Promise<Result<CompactionConditions | null, AppError>>;
    /** 端口无失败位、apps set 路径按异常收口：schema 违约在写入口仍 throw。 */
    setConditions(conditions: CompactionConditions): Promise<void>;
    clearConditions(): Promise<void>;
}
