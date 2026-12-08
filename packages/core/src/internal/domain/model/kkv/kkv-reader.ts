/**
 * Minimal KKV read/write port for domain repositories.
 *
 * @module domain/model/kkv/kkv-reader.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";

/** Subset of application KKV service for domain persistence adapters. */
export interface KkvReaderPort {
    get(module: string, key: string): Promise<Result<string, AppError>>;
    set(module: string, key: string, value: string): Promise<void>;
    delete(module: string, key: string): Promise<Result<void, AppError>>;
}
