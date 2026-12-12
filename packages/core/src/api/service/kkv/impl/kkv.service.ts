/**
 * Default KKV service implementation.
 *
 * @module service/kkv/impl/kkv.service
 */

import { CoreInternal } from "@/api/registry/core-internal.js";
import { SqliteKkvRepository } from "@/internal/domain/repo/kkv/impl/sqlite-kkv.repository.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import type { KkvService } from "@/api/model/kkv/kkv.js";

/**
 * KKV service delegating to {@link SqliteKkvRepository}（登记表 `kkv` 行体）：
 * 事务外取仓储统一经内部行 repos（仓储按当代连接现造缓存；仓储无状态，行为不变）。
 */
export class DefaultKkvService implements KkvService {
    private get repos() { return CoreInternal.get("repos"); }

    listKeys(module: string): Promise<string[]> {
        return this.repos.get(SqliteKkvRepository).listKeys(module);
    }

    async get(module: string, key: string): Promise<Result<string, AppError>> {
        const entry = await this.repos.get(SqliteKkvRepository).get(module, key);
        if (entry == null) {
            return Result.err(new AppError("KKV_NOT_FOUND", { detail: `KKV key not found: ${module}/${key}`, module, key }));
        }
        return Result.ok(entry.value);
    }

    set(module: string, key: string, value: string): Promise<void> {
        return this.repos.get(SqliteKkvRepository).set(module, key, value);
    }

    async delete(module: string, key: string): Promise<Result<void, AppError>> {
        const deleted = await this.repos.get(SqliteKkvRepository).delete(module, key);
        if (!deleted) {
            return Result.err(new AppError("KKV_NOT_FOUND", { detail: `KKV key not found: ${module}/${key}`, module, key }));
        }
        return Result.ok(undefined);
    }
}
