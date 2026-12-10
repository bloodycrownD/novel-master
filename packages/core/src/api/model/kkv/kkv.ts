/**
 * KKV 能力契约（module 隔离的键值存储读写）。
 *
 * service-rules §9.1 core-persistence-model 行：类型自
 * internal/domain/model/kkv/kkv.ts 上移公开类型层（本文件为真源）；
 * 实现由 `api/service/kkv` 提供。
 *
 * @module api/model/kkv/kkv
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