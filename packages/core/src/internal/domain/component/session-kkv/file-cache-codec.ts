/**
 * file_cache 域编解码：缓存键与载荷 JSON 契约。
 *
 * @module domain/component/session-kkv/file-cache-codec
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { WorkplaceDisplayStatus } from "@/api/model/workplace/workplace.js";

export type { WorkplaceDisplayStatus };

/** 本模块的领域失败：文件缓存载荷非法（本模块不抛，调用方按 miss 降级）。 */
type FileCacheCodecError = AppError<"WORKPLACE_INVALID_FILE_CACHE">;

/** `file_cache` 值：`{ body, mtimeMs }`。 */
export type FileCachePayload = {
    readonly body: string;
    readonly mtimeMs: number;
};

export const FileCacheCodec = {
    /** 生成 file_cache 键：`{status}:{path}`，如 `full:/a.md`。 */
    fileCacheKey(status: WorkplaceDisplayStatus, path: string): string {
        return `${status}:${path}`;
    },

    /** 序列化文件缓存载荷（写出方与解析方共用同一键序）。 */
    serializeFileCachePayload(payload: FileCachePayload): string {
        return JSON.stringify(payload);
    },

    /** 解析文件缓存 JSON；非法结构返回 `Err`（key `WORKPLACE_INVALID_FILE_CACHE`）。 */
    parseFileCachePayload(raw: string): Result<FileCachePayload, FileCacheCodecError> {
        let parsed: unknown;
        try {
            parsed = JSON.parse(raw);
        } catch (cause) {
            return Result.err(new AppError("WORKPLACE_INVALID_FILE_CACHE", { detail: "file cache payload is not valid json", ...{ cause } }));
        }
        if (parsed != null && typeof parsed === "object") {
            const body = (parsed as { body?: unknown }).body;
            const mtimeMs = (parsed as { mtimeMs?: unknown }).mtimeMs;
            if (typeof body === "string" && typeof mtimeMs === "number" && Number.isFinite(mtimeMs)) {
                return Result.ok({ body, mtimeMs });
            }
            return Result.err(new AppError("WORKPLACE_INVALID_FILE_CACHE", { detail: "file cache payload must be { body: string, mtimeMs: finite number }" }));
        }
        return Result.err(new AppError("WORKPLACE_INVALID_FILE_CACHE", { detail: "file cache payload must be an object" }));
    },
} as const;
