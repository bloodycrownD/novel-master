/**
 * KKV 存储访问管理器（服务层不碰存储守卫清偿：api/service/kkv 的仓储触碰收进
 * 本层，登记内部行 `kkvManager`，`DefaultKkvService` 逐方法转调。仓储行在事务内
 * 绑事务连接、事务外绑根连接。
 *
 * @module domain/manager/kkv/kkv.manager
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";

/** KKV 存储访问（取仓储统一经具名行 kkvRepository）。 */
export class KkvManager {
    private get kkvRepository() { return CoreContainer.get("kkvRepository"); }

    listKeys(module: string): Promise<Result<string[], AppError>> {
        return this.kkvRepository.listKeys(module);
    }

    async get(module: string, key: string): Promise<Result<string, AppError>> {
        const found = await this.kkvRepository.get(module, key);
        if (!found.ok) {
            return Result.err(found.error);
        }
        if (found.value == null) {
            return Result.err(new AppError("KKV_NOT_FOUND", { detail: `KKV key not found: ${module}/${key}`, module, key }));
        }
        return Result.ok(found.value.value);
    }

    set(module: string, key: string, value: string): Promise<Result<void, AppError>> {
        return this.kkvRepository.set(module, key, value);
    }

    async delete(module: string, key: string): Promise<Result<void, AppError>> {
        const deleted = await this.kkvRepository.delete(module, key);
        if (!deleted.ok) {
            return Result.err(deleted.error);
        }
        return deleted.value ? Result.ok(undefined) : Result.err(new AppError("KKV_NOT_FOUND", { detail: `KKV key not found: ${module}/${key}`, module, key }));
    }
}
