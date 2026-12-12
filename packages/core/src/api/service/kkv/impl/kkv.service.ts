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
 * 依赖构造参数改取值属性，仓储按连接现造（仓储无状态，行为不变）。
 */
export class DefaultKkvService implements KkvService {
    private get repo() { return new SqliteKkvRepository(CoreInternal.get("conn")); }

    listKeys(module: string): Promise<string[]> {
        return this.repo.listKeys(module);
    }

    async get(module: string, key: string): Promise<Result<string, AppError>> {
        const entry = await this.repo.get(module, key);
        if (entry == null) {
            return Result.err(new AppError("KKV_NOT_FOUND", { detail: `KKV key not found: ${module}/${key}`, module, key }));
        }
        return Result.ok(entry.value);
    }

    set(module: string, key: string, value: string): Promise<void> {
        return this.repo.set(module, key, value);
    }

    async delete(module: string, key: string): Promise<Result<void, AppError>> {
        const deleted = await this.repo.delete(module, key);
        if (!deleted) {
            return Result.err(new AppError("KKV_NOT_FOUND", { detail: `KKV key not found: ${module}/${key}`, module, key }));
        }
        return Result.ok(undefined);
    }
}
