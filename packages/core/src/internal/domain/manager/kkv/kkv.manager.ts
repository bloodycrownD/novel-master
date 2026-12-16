/**
 * KKV 存储访问管理器（服务层不碰存储守卫清偿：api/service/kkv 的仓储触碰收进
 * 本层，登记内部行 `kkvManager`，`DefaultKkvService` 逐方法转调；方法体逐字
 * 保留，仅依赖改取值属性取行——仓储按当代连接经内部行 repos 现造缓存，仓储
 * 无状态，行为不变）。
 *
 * @module domain/manager/kkv/kkv.manager
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { SqliteKkvRepository } from "@/internal/domain/repository/kkv/impl/sqlite-kkv.repository.js";

/** KKV 存储访问（事务外取仓储统一经内部行 repos）。 */
export class KkvManager {
    private get repos() { return CoreContainer.get("repositoryManager"); }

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
