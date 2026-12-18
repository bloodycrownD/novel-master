/**
 * KKV 服务端口（`@novel-master/core/service/kkv`）：module 隔离的键值存储读写契约。
 *
 * 实现由 `api/service/kkv` 提供，实例是登记表 `kkv` 行。
 *
 * @module api/service/kkv/port/kkv.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";

/**
 * Module-scoped key-value store.
 *
 * @remarks Keys are isolated per module; get/delete on a missing key return
 * `Result.err` with `KKV_NOT_FOUND`（已知失败走返回值，未知异常仍走 throw）。
 */
export interface KkvService {
    listKeys(module: string): Promise<Result<string[], AppError>>;

    get(module: string, key: string): Promise<Result<string, AppError>>;

    set(module: string, key: string, value: string): Promise<Result<void, AppError>>;

    delete(module: string, key: string): Promise<Result<void, AppError>>;
}
