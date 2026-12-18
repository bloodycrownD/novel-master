/**
 * KKV repository port (core-internal).
 *
 * @module domain/repo/kkv/kkv.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { KkvEntry } from "../../../model/kkv/kkv-entry.js";

/**
 * Persistence contract for `kkv_entry` rows.
 */
export interface KkvPort {
    listKeys(module: string): Promise<Result<string[], AppError>>;

    get(module: string, key: string): Promise<Result<KkvEntry | null, AppError>>;

    set(module: string, key: string, value: string): Promise<Result<void, AppError>>;

    delete(module: string, key: string): Promise<Result<boolean, AppError>>;
}
