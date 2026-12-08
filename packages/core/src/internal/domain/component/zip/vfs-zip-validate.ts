/**
 * Pure validation for VFS ZIP import payloads.
 *
 * @module domain/component/zip/vfs-zip-validate
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { VfsZipPath } from "./vfs-zip-path.js";

// 闸门常量搬到 vfs-zip-limits.ts（解析器也要用同一组值，独立成模块才能避免
// 解析器 ←→ 校验器的循环依赖）。这里 import + 再导出，保持既有 import 面不变。
import { VFS_ZIP_MAX_UNCOMPRESSED_BYTES, VFS_ZIP_MAX_ENTRY_COUNT, VFS_ZIP_MAX_ENTRY_PATH_LEN } from "./vfs-zip-limits.js";

export { VFS_ZIP_MAX_UNCOMPRESSED_BYTES, VFS_ZIP_MAX_ENTRY_COUNT, VFS_ZIP_MAX_ENTRY_PATH_LEN };

/** Validated ZIP payload ready for DB import. */
interface VfsZipValidatedPayload {
    readonly files: ReadonlyMap<string, string>;
    /** Logical directory paths (e.g. `/empty-dir`), shallow paths first. */
    readonly directories: readonly string[];
}

/** validateEntries 的失败载荷（含路径映射透传的 `VFS_INVALID_PATH`）。 */
type VfsZipValidateError = AppError<"VFS_ZIP_INVALID_ARCHIVE" | "VFS_ZIP_INVALID_PATH" | "VFS_ZIP_INVALID_UTF8" | "VFS_ZIP_DUPLICATE_PATH" | "VFS_ZIP_PAYLOAD_TOO_LARGE" | "VFS_INVALID_PATH">;

const WINDOWS_DRIVE_PATH = /^[a-zA-Z]:[\\/]/;

export const VfsZipValidate = {
    /**
   * Decodes bytes as UTF-8 text; rejects invalid sequences.
   * Uses round-trip encoding (not `fatal: true`) so Hermes matches Node behavior.
   *
   * nm-style: keep-public — validateEntries 导入管线的 UTF-8 闸步骤（BOM 剥离 + round-trip 字节级比对，为对齐 Hermes 与 Node 行为而不用 fatal: true）；同文件唯一调用方是管线主入口 validateEntries（其 keep-public 注明步骤族口径），判据单测直钉本步骤。
   */
    decodeUtf8Entry(bytes: Uint8Array, entryName: string): Result<string, AppError<"VFS_ZIP_INVALID_UTF8">> {
        // 去掉 UTF-8 BOM 再解码；round-trip 比对覆盖 BOM 之后的每个字节。
        const payload = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? bytes.subarray(3) : bytes;
        const decoded = new TextDecoder("utf-8").decode(payload);
        const roundTrip = new TextEncoder().encode(decoded);
        let same = payload.length === roundTrip.length;
        for (let i = 0; same && i < payload.length; i++) {
            same = payload[i] === roundTrip[i];
        }
        if (!same) {
            return Result.err(new AppError("VFS_ZIP_INVALID_UTF8", { detail: `ZIP entry "${entryName}" is not valid UTF-8 text (${bytes.byteLength} bytes)` }));
        }
        return Result.ok(decoded);
    },

    assertEntryNameAllowed(entryName: string): VfsZipValidateError | null {
        if (entryName.length === 0) {
            return null;
        }
        if (entryName.length > VFS_ZIP_MAX_ENTRY_PATH_LEN) {
            return new AppError("VFS_ZIP_PAYLOAD_TOO_LARGE", { detail: `ZIP entry path exceeds ${VFS_ZIP_MAX_ENTRY_PATH_LEN} characters: ${entryName}` });
        }
        if (entryName.includes("\\")) {
            return new AppError("VFS_ZIP_INVALID_PATH", { detail: `backslash in ZIP entry: ${entryName}` });
        }
        if (entryName.includes("..")) {
            return new AppError("VFS_ZIP_INVALID_PATH", { detail: `parent segment in ZIP entry: ${entryName}` });
        }
        if (WINDOWS_DRIVE_PATH.test(entryName)) {
            return new AppError("VFS_ZIP_INVALID_PATH", { detail: `absolute Windows path in ZIP: ${entryName}` });
        }
        const lower = entryName.toLowerCase();
        if (lower.startsWith("projects/") || lower.startsWith("/projects/")) {
            return new AppError("VFS_ZIP_INVALID_PATH", { detail: `cross-domain path prefix in ZIP entry: ${entryName}` });
        }
        return null;
    },

    /**
   * Validates raw ZIP entries and returns files + explicit empty directories.
   * Does not touch the database.
   *
   * scope 维度已随统一路径删除（变更点 12）：entry 名形状校验由
   * {@link VfsZipValidate.assertEntryNameAllowed} 承担，越界可见性由 Step 8 的
   * FilteringVfsService 在服务层过滤；防误嵌套语义重述为「条目不得逃出
   * targetDir」（相对名禁 `..` / 绝对段已在名称校验拦下，此处对拼接后的
   * 逻辑路径再验一道包含关系）。
   *
   * @param directoryPath - 导入目标目录；entry 相对该目录。
   */
    // nm-style: keep-public — ZIP 导入校验管线的主入口（名称闸 → 目录映射 → 容量闸 → 防逃逸四段），decodeUtf8Entry / assertEntryNameAllowed 是它的步骤族，vfs-zip-io 单点调用是管线分层。
    validateEntries(entries: ReadonlyMap<string, Uint8Array>, directoryPath?: string): Result<VfsZipValidatedPayload, VfsZipValidateError> {
        const dirResult = VfsZipPath.resolveDirectoryPath(directoryPath);
        if (!dirResult.ok) return Result.err(dirResult.error);
        const targetDir = dirResult.value;
        const fileEntries: Array<{ entryName: string; bytes: Uint8Array }> = [];
        const directoryEntries: string[] = [];
        let totalBytes = 0;

        for (const [entryName, bytes] of entries) {
            // macOS / archiver noise — skipped on import, not mapped to logical paths.
            const lowerName = entryName.toLowerCase();
            if (lowerName === "__macosx" || lowerName.startsWith("__macosx/") || lowerName === ".ds_store" || lowerName.endsWith("/.ds_store")) {
                continue;
            }
            if (entryName.endsWith("/")) {
                const dirKey = entryName.replace(/\/+$/, "");
                const nameError = VfsZipValidate.assertEntryNameAllowed(dirKey);
                if (nameError != null) return Result.err(nameError);
                if (bytes.byteLength > 0) {
                    return Result.err(new AppError("VFS_ZIP_INVALID_ARCHIVE", { detail: `ZIP directory entry "${entryName}" must be empty (${bytes.byteLength} bytes)` }));
                }
                directoryEntries.push(entryName);
                continue;
            }
            if (entryName.length === 0) {
                continue;
            }
            const nameError = VfsZipValidate.assertEntryNameAllowed(entryName);
            if (nameError != null) return Result.err(nameError);
            totalBytes += bytes.byteLength;
            fileEntries.push({ entryName, bytes });
        }

        const directoryLogicals: string[] = [];
        for (const entryName of directoryEntries) {
            const logical = VfsZipPath.logicalFromDirectoryEntryRelativeToDirectory(entryName, targetDir);
            if (!logical.ok) return Result.err(logical.error);
            if (!directoryLogicals.includes(logical.value)) {
                directoryLogicals.push(logical.value);
            }
        }

        const entryCount = fileEntries.length + directoryLogicals.length;
        if (entryCount > VFS_ZIP_MAX_ENTRY_COUNT) {
            return Result.err(new AppError("VFS_ZIP_PAYLOAD_TOO_LARGE", { detail: `ZIP exceeds ${VFS_ZIP_MAX_ENTRY_COUNT} entries` }));
        }
        if (totalBytes > VFS_ZIP_MAX_UNCOMPRESSED_BYTES) {
            return Result.err(new AppError("VFS_ZIP_PAYLOAD_TOO_LARGE", { detail: `ZIP uncompressed payload exceeds ${VFS_ZIP_MAX_UNCOMPRESSED_BYTES} bytes` }));
        }

        const files = new Map<string, string>();
        for (const { entryName, bytes } of fileEntries) {
            const logical = VfsZipPath.logicalFromEntryRelativeToDirectory(entryName, targetDir);
            if (!logical.ok) return Result.err(logical.error);
            if (files.has(logical.value) || directoryLogicals.includes(logical.value)) {
                return Result.err(new AppError("VFS_ZIP_DUPLICATE_PATH", { detail: `duplicate logical path: ${logical.value}` }));
            }
            const content = VfsZipValidate.decodeUtf8Entry(bytes, entryName);
            if (!content.ok) return Result.err(content.error);
            files.set(logical.value, content.value);
        }

        // 防误嵌套（变更点 17）：条目不得逃出 targetDir——等于目标目录或落在
        // 「targetDir + '/'」前缀内；必须在任何写库前硬失败。
        const containmentPrefix = targetDir === "/" ? "/" : `${targetDir}/`;
        for (const logical of [...files.keys(), ...directoryLogicals]) {
            if (logical !== targetDir && !logical.startsWith(containmentPrefix)) {
                return Result.err(new AppError("VFS_ZIP_INVALID_PATH", { detail: `ZIP entry escapes target directory: ${logical}` }));
            }
        }

        directoryLogicals.sort((a, b) => a.length - b.length);

        return Result.ok({ files, directories: directoryLogicals });
    },
} as const;
