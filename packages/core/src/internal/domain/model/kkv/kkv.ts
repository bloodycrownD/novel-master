/**
 * KKV 能力契约（module 隔离的键值存储读写）。
 *
 * 实现由 `service/kkv` 提供。
 *
 * @module domain/model/kkv/kkv.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";

/**
 * Module-scoped key-value store.
 *
 * @remarks Keys are isolated per module; get/delete on a missing key return
 * `Result.err` with `KKV_NOT_FOUND`（已知失败走返回值，未知异常仍走 throw）。
 */
export interface KkvService {
    listKeys(module: string): Promise<string[]>;

    get(module: string, key: string): Promise<Result<string, AppError>>;

    set(module: string, key: string, value: string): Promise<void>;

    delete(module: string, key: string): Promise<Result<void, AppError>>;
}
