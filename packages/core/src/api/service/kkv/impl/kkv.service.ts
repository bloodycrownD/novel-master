/**
 * Default KKV service implementation.
 *
 * @module service/kkv/impl/kkv.service
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { KkvService } from "@/api/model/kkv/kkv.js";

/**
 * KKV service（登记表 `kkv` 行体）：存储访问收进管理器内部行 `kkvManager`
 * （服务层不碰存储守卫：api/service 零仓储触碰），本类按端口面逐方法转调。
 */
export class DefaultKkvService implements KkvService {
    private get manager() { return CoreContainer.get("kkvManager"); }

    listKeys(module: string): Promise<Result<string[], AppError>> {
        return this.manager.listKeys(module);
    }

    async get(module: string, key: string): Promise<Result<string, AppError>> {
        return this.manager.get(module, key);
    }

    set(module: string, key: string, value: string): Promise<Result<void, AppError>> {
        return this.manager.set(module, key, value);
    }

    async delete(module: string, key: string): Promise<Result<void, AppError>> {
        return this.manager.delete(module, key);
    }
}
