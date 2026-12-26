/**
 * 文件树导入导出服务：负责 zip / 角色卡整树导入、批量文件导入，以及 zip / 文件导出。
 * 目标合不合法、目标下已有哪些文件、落库事务在导入管理器；导出取数在导出管理器；本服务只做解析与编排，
 * 并在每次导入导出前后发开始 / 结束事件。
 *
 * @module api/service/vfs/impl/vfs-io.service
 */

import { Encoding } from "@/api/common/util/encoding.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Path } from "@/api/common/util/path.js";
import { ZipBuild } from "@/api/common/zip/zip-build.js";
import { ZipParse } from "@/api/common/zip/zip-parse.js";
import { ZIP_MAX_ENTRY_PATH_LEN } from "@/api/common/zip/zip-limits.js";
import { CHARACTER_CARD_MAX_FILE_COUNT, CHARACTER_CARD_MAX_INPUT_BYTES, CHARACTER_CARD_MAX_SINGLE_FILE_BYTES, CHARACTER_CARD_MAX_TOTAL_CONTENT_BYTES } from "@/api/model/vfs/character-card-limits.js";
import type { VfsExportedFiles, VfsImportFileEntry, VfsImportFilesOutcome, VfsImportOutcome } from "@/api/model/vfs/vfs-io.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { EVENT_VFS_EXPORT_FINISHED, EVENT_VFS_EXPORT_STARTED, EVENT_VFS_IMPORT_FINISHED, EVENT_VFS_IMPORT_STARTED } from "@/api/model/events/event-types.js";
import type { SimpleEventBus } from "@/api/common/events/simple-event-bus.js";
import type { VfsIoService } from "@/api/service/vfs/port/vfs-io.port.js";
import { CharacterCardToMdTreeParser } from "@/internal/domain/component/character-card/character-card-to-md-tree.parser.js";
import { VfsEntryNameValidator } from "@/internal/domain/component/vfs/vfs-entry-name.validator.js";

export class DefaultVfsIoService implements VfsIoService {
    private get vfsImportManager() {
        return CoreContainer.get("vfsImportManager");
    }

    private get vfsExportManager() {
        return CoreContainer.get("vfsExportManager");
    }

    /** 进程内事件总线：导入导出前后的开始 / 结束事件从这里发。 */
    private get eventBus(): SimpleEventBus { return CoreContainer.get("eventBus"); }

    /** 包住一次导入或导出：动手前发开始事件，无论成败在 finally 里发结束事件。 */
    private async transfer<T>(kind: "import" | "export", path: string, run: () => Promise<Result<T, AppError>>): Promise<Result<T, AppError>> {
        this.eventBus.publish(kind === "import" ? EVENT_VFS_IMPORT_STARTED : EVENT_VFS_EXPORT_STARTED, { path });
        try {
            return await run();
        } finally {
            this.eventBus.publish(kind === "import" ? EVENT_VFS_IMPORT_FINISHED : EVENT_VFS_EXPORT_FINISHED, { path });
        }
    }

    async importZip(p: { bytes: Uint8Array; targetPath: string; overwriteConfirmed?: boolean }): Promise<Result<VfsImportOutcome, AppError>> {
        return this.transfer("import", p.targetPath, () => this.importZipInner(p));
    }

    private async importZipInner(p: { bytes: Uint8Array; targetPath: string; overwriteConfirmed?: boolean }): Promise<Result<VfsImportOutcome, AppError>> {
        const target = await this.vfsImportManager.checkTarget(p.targetPath);
        if (!target.ok) {
            return Result.err(target.error);
        }
        const parsed = ZipParse.parse(p.bytes);
        if (!parsed.ok) {
            return Result.err(parsed.error);
        }
        const files = new Map<string, string>();
        const directoryPaths = new Set<string>();
        for (const [entryName, bytes] of parsed.value) {
            const lowerName = entryName.toLowerCase();
            if (lowerName === "__macosx" || lowerName.startsWith("__macosx/") || lowerName === ".ds_store" || lowerName.endsWith("/.ds_store")) {
                continue;
            }
            const isDirectory = entryName.endsWith("/");
            if (!isDirectory && entryName.length === 0) {
                continue;
            }
            const relativePath = isDirectory ? entryName.replace(/\/+$/, "") : entryName;
            if (this.vfsImportManager.hasProjectsTopPrefix(relativePath)) {
                return Result.err(new AppError("VFS_ZIP_INVALID_PATH", { path: entryName, detail: `cross-domain path prefix in ZIP entry: ${entryName}` }));
            }
            if (relativePath.length > ZIP_MAX_ENTRY_PATH_LEN) {
                return Result.err(new AppError("VFS_ZIP_PAYLOAD_TOO_LARGE", { detail: `ZIP entry path exceeds ${ZIP_MAX_ENTRY_PATH_LEN} characters: ${relativePath}` }));
            }
            const name = VfsEntryNameValidator.validateRelativePath(relativePath);
            if (!name.ok) {
                return Result.err(new AppError("VFS_ZIP_INVALID_PATH", { path: entryName, descriptor: { key: name.error.messageKey ?? "error.vfs.invalid_name.blank" }, detail: `invalid ZIP entry path: ${entryName}` }));
            }
            const logical = Path.join(target.value.targetPath, relativePath);
            if (!logical.ok) {
                return Result.err(logical.error);
            }
            if (isDirectory) {
                if (bytes.byteLength > 0) {
                    return Result.err(new AppError("VFS_ZIP_INVALID_ARCHIVE", { detail: `ZIP directory entry "${entryName}" must be empty (${bytes.byteLength} bytes)` }));
                }
                directoryPaths.add(logical.value);
                continue;
            }
            const decoded = Encoding.decodeUtf8Text(bytes);
            if (decoded == null) {
                return Result.err(new AppError("VFS_ZIP_INVALID_UTF8", { detail: `ZIP entry "${entryName}" is not valid UTF-8 text (${bytes.byteLength} bytes)` }));
            }
            files.set(logical.value, decoded);
        }
        if (p.overwriteConfirmed === true || target.value.conflicts.length === 0) {
            const replaced = await this.vfsImportManager.replaceSubtree({ targetPath: target.value.targetPath, files: { files, directoryPaths: [...directoryPaths] }.files, directoryPaths: { files, directoryPaths: [...directoryPaths] }.directoryPaths });
            return replaced.ok ? Result.ok({ status: "applied", written: replaced.value }) : Result.err(replaced.error);
        }
        return Result.ok({ status: "needs-confirm", conflicts: target.value.conflicts });
    }

    async importCharacterCard(p: { bytes: Uint8Array; targetPath: string; overwriteConfirmed?: boolean }): Promise<Result<VfsImportOutcome, AppError>> {
        return this.transfer("import", p.targetPath, () => this.importCharacterCardInner(p));
    }

    private async importCharacterCardInner(p: { bytes: Uint8Array; targetPath: string; overwriteConfirmed?: boolean }): Promise<Result<VfsImportOutcome, AppError>> {
        const target = await this.vfsImportManager.checkTarget(p.targetPath);
        if (!target.ok) {
            return Result.err(target.error);
        }
        if (p.bytes.length > CHARACTER_CARD_MAX_INPUT_BYTES) {
            return Result.err(new AppError("VFS_CHARACTER_CARD_TOO_LARGE", { descriptor: { key: "error.vfs.character_card_too_large.input", params: { size_bytes: p.bytes.length, limit_bytes: CHARACTER_CARD_MAX_INPUT_BYTES } } }));
        }
        const parsed = CharacterCardToMdTreeParser.parse(p.bytes);
        if (!parsed.ok) {
            return Result.err(parsed.error);
        }
        if (parsed.value.size > CHARACTER_CARD_MAX_FILE_COUNT) {
            return Result.err(new AppError("VFS_CHARACTER_CARD_TOO_LARGE", { descriptor: { key: "error.vfs.character_card_too_large.file_count", params: { count: parsed.value.size, limit: CHARACTER_CARD_MAX_FILE_COUNT } } }));
        }
        const files = new Map<string, string>();
        let totalBytes = 0;
        for (const [relativePath, content] of parsed.value) {
            if (relativePath.length > ZIP_MAX_ENTRY_PATH_LEN) {
                return Result.err(new AppError("VFS_CHARACTER_CARD_INVALID_PATH", { path: relativePath, detail: `md tree path exceeds ${ZIP_MAX_ENTRY_PATH_LEN} characters: ${relativePath}` }));
            }
            const name = VfsEntryNameValidator.validateRelativePath(relativePath);
            if (!name.ok) {
                return Result.err(new AppError("VFS_CHARACTER_CARD_INVALID_PATH", { path: relativePath, descriptor: { key: name.error.messageKey ?? "error.vfs.invalid_name.blank" }, detail: `invalid character card path: ${relativePath}` }));
            }
            const logical = Path.join(target.value.targetPath, relativePath);
            if (!logical.ok) {
                return Result.err(new AppError("VFS_CHARACTER_CARD_INVALID_PATH", { path: relativePath, detail: logical.error.message }));
            }
            const sizeBytes = Encoding.utf8ByteLength(content);
            totalBytes += sizeBytes;
            if (sizeBytes > CHARACTER_CARD_MAX_SINGLE_FILE_BYTES) {
                return Result.err(new AppError("VFS_CHARACTER_CARD_TOO_LARGE", { descriptor: { key: "error.vfs.character_card_too_large.single_file", params: { logical: logical.value, size_bytes: sizeBytes, limit_bytes: CHARACTER_CARD_MAX_SINGLE_FILE_BYTES } } }));
            }
            if (totalBytes > CHARACTER_CARD_MAX_TOTAL_CONTENT_BYTES) {
                return Result.err(new AppError("VFS_CHARACTER_CARD_TOO_LARGE", { descriptor: { key: "error.vfs.character_card_too_large.total_content", params: { total_bytes: totalBytes, limit_bytes: CHARACTER_CARD_MAX_TOTAL_CONTENT_BYTES } } }));
            }
            files.set(logical.value, content);
        }
        if (p.overwriteConfirmed === true || target.value.conflicts.length === 0) {
            const replaced = await this.vfsImportManager.replaceSubtree({ targetPath: target.value.targetPath, files: { files, directoryPaths: [] }.files, directoryPaths: { files, directoryPaths: [] }.directoryPaths });
            return replaced.ok ? Result.ok({ status: "applied", written: replaced.value }) : Result.err(replaced.error);
        }
        return Result.ok({ status: "needs-confirm", conflicts: target.value.conflicts });
    }

    async importFiles(p: { targetDir: string; entries: readonly VfsImportFileEntry[]; overwriteConfirmed: boolean }): Promise<Result<VfsImportFilesOutcome, AppError>> {
        return this.transfer("import", p.targetDir, () => this.importFilesInner(p));
    }

    private async importFilesInner(p: { targetDir: string; entries: readonly VfsImportFileEntry[]; overwriteConfirmed: boolean }): Promise<Result<VfsImportFilesOutcome, AppError>> {
        const target = Path.normalize(p.targetDir);
        if (!target.ok) {
            return Result.err(target.error);
        }
        const files = new Map<string, string>();
        const directoryPaths: string[] = [];
        const skippedBinary: string[] = [];
        for (const entry of p.entries) {
            const name = VfsEntryNameValidator.validateRelativePath(entry.relativePath);
            if (!name.ok) {
                return Result.err(new AppError("VFS_INVALID_PATH", { path: entry.relativePath, descriptor: { key: name.error.messageKey ?? "error.vfs.invalid_name.blank" }, detail: `invalid import path: ${entry.relativePath}` }));
            }
            const logical = Path.join(target.value, entry.relativePath);
            if (!logical.ok) {
                return Result.err(logical.error);
            }
            if (entry.kind === "directory") {
                directoryPaths.push(logical.value);
                continue;
            }
            const content = Encoding.decodeUtf8Text(entry.bytes);
            if (content == null) {
                skippedBinary.push(entry.relativePath);
                continue;
            }
            files.set(logical.value, content);
        }
        const outcome = await this.vfsImportManager.writeFiles({ targetDir: target.value, files, directoryPaths, overwrite: p.overwriteConfirmed });
        if (!outcome.ok) {
            return Result.err(outcome.error);
        }
        if (p.overwriteConfirmed || outcome.value.conflicts.length === 0) {
            return Result.ok({ kind: "done", written: outcome.value.written, skippedBinary });
        }
        return Result.ok({ kind: "needs-confirm", conflicts: outcome.value.conflicts });
    }

    async exportZip(p: { baseDirectory: string; paths: readonly string[] }): Promise<Result<Uint8Array, AppError>> {
        return this.transfer("export", p.baseDirectory, () => this.exportZipInner(p));
    }

    private async exportZipInner(p: { baseDirectory: string; paths: readonly string[] }): Promise<Result<Uint8Array, AppError>> {
        const exported = await this.vfsExportManager.export(p.paths);
        if (!exported.ok) {
            return Result.err(exported.error);
        }
        const files = new Map<string, string>();
        for (const file of exported.value.files) {
            const relative = Path.relative(p.baseDirectory, file.path);
            if (!relative.ok) {
                return Result.err(new AppError("VFS_ZIP_INVALID_PATH", { path: file.path, detail: relative.error.message }));
            }
            if (relative.value.length === 0) {
                return Result.err(new AppError("VFS_ZIP_INVALID_PATH", { path: file.path, detail: `export base path is a file, not a directory: ${file.path}` }));
            }
            files.set(relative.value, file.content);
        }
        const directoryEntryNames = new Set<string>();
        for (const directoryPath of exported.value.directoryPaths) {
            const relative = Path.relative(p.baseDirectory, directoryPath);
            if (relative.ok && relative.value.length > 0) {
                directoryEntryNames.add(`${relative.value}/`);
            }
        }
        return Result.ok(ZipBuild.build(files, [...directoryEntryNames]));
    }

    exportFiles(p: { paths: readonly string[] }): Promise<Result<VfsExportedFiles, AppError>> {
        return this.transfer("export", p.paths[0] ?? "", () => this.vfsExportManager.export(p.paths));
    }
}
