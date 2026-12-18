/**
 * 将 ZIP 字节解析为条目名 → 原始字节映射（含 `dir/` 目录标记）。
 *
 * @module api/common/zip/zip-parse
 */

import { unzipSync } from "fflate";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { ZipCentralDir } from "./zip-central-dir.js";
import { DEFAULT_ZIP_LIMITS, type ZipLimits } from "./zip-limits.js";

/** EOCD（`PK\x05\x06`）签名。 */
const EOCD_SIGNATURE = 0x06054b50;
const EOCD_MIN_BYTES = 22;
/** EOCD 注释最长 0xffff 字节，回扫窗口 = 22 + 注释上限。 */
const EOCD_MAX_COMMENT_BYTES = 0xffff;

/** parse 的失败载荷。 */
type ZipParseError = AppError<"VFS_ZIP_INVALID_ARCHIVE" | "VFS_ZIP_INVALID_UTF8" | "VFS_ZIP_PAYLOAD_TOO_LARGE">;

export const ZipParse = {
    parse(zipBytes: Uint8Array, limits: ZipLimits = DEFAULT_ZIP_LIMITS): Result<Map<string, Uint8Array>, ZipParseError> {
        const hasMagic = zipBytes.length >= 4 && zipBytes[0] === 0x50 && zipBytes[1] === 0x4b && (zipBytes[2] === 0x03 || zipBytes[2] === 0x05 || zipBytes[2] === 0x07) && (zipBytes[3] === 0x04 || zipBytes[3] === 0x06 || zipBytes[3] === 0x08);
        if (hasMagic) {
            const searchStart = Math.max(0, zipBytes.length - (EOCD_MIN_BYTES + EOCD_MAX_COMMENT_BYTES));
            let hasEocd = false;
            for (let i = zipBytes.length - EOCD_MIN_BYTES; i >= searchStart; i--) {
                if (ZipCentralDir.readUInt32LE(zipBytes, i) === EOCD_SIGNATURE) {
                    hasEocd = true;
                    break;
                }
            }
            if (hasEocd) {
                const central = ZipCentralDir.parse(zipBytes, limits);
                if (central.ok) {
                    return Result.ok(new Map(central.value.map((entry) => [entry.entryName, entry.data])));
                }
                // 闸门命中**绝不回退**：中央目录分支返回的 PAYLOAD_TOO_LARGE 若被当成
                // 「中央目录解析失败」而回退 fflate，闸门就被完全绕过，且 `unzipSync`
                // 仍会把整包解出来 ⇒ OOM 照旧。
                if (central.error.key === "VFS_ZIP_PAYLOAD_TOO_LARGE") return Result.err(central.error);

                // 中央目录解析失败时回退 fflate，兼容原生 zip 等边缘格式。
                let raw: Record<string, Uint8Array>;
                try {
                    raw = unzipSync(zipBytes);
                } catch {
                    return Result.err(new AppError("VFS_ZIP_INVALID_ARCHIVE", { detail: "failed to read ZIP archive" }));
                }

                // 事后判限：key 数 + 总体积。这条路径**无法增量闸**（`unzipSync` 一次解完整包），
                // 所以只能在事后判；至少不让超限结果**进入**上层（进而落库）。
                const names = Object.keys(raw);
                if (names.length <= limits.maxEntryCount) {
                    let totalBytes = 0;
                    for (const name of names) {
                        totalBytes += raw[name]!.length;
                        if (totalBytes > limits.maxUncompressedBytes) {
                            return Result.err(new AppError("VFS_ZIP_PAYLOAD_TOO_LARGE", { detail: `ZIP uncompressed size ${totalBytes} exceeds limit ${limits.maxUncompressedBytes}` }));
                        }
                    }
                    return Result.ok(new Map(Object.entries(raw)));
                }
                return Result.err(new AppError("VFS_ZIP_PAYLOAD_TOO_LARGE", { detail: `ZIP entry count ${names.length} exceeds limit ${limits.maxEntryCount}` }));
            }
            return Result.err(new AppError("VFS_ZIP_INVALID_ARCHIVE", { detail: `ZIP archive incomplete or corrupt (${zipBytes.length} bytes, missing EOCD)` }));
        }
        return Result.err(new AppError("VFS_ZIP_INVALID_ARCHIVE", { detail: `not a ZIP archive (${zipBytes.length} bytes)` }));
    },
} as const;
