/**
 * VFS 导出管理器：按选中路径读出文件行与目录绝对路径。
 *
 * 选中的路径先用一次查询判断存在与否、是文件还是目录（条目表，不带正文）；
 * 选中的是目录时用条目仓储一条子树查询取子树内条目行（路径、种类、内容指纹），
 * 再按指纹经正文仓储批量取正文；选中的是文件时直接按条目头上的指纹批量取正文。
 * 不存在的选中路径返回 VFS_NOT_FOUND，
 * 不静默跳过；同一条目被多次选中只出一次。本次导出范围内读不出正文的文件路径全部收集到
 * 错误的 `lostPaths` 里统一返回（整体失败、不产出缺文件的压缩包）。导出成 zip（相对路径换算与打包）也在这里做。
 *
 * @module domain/manager/vfs/vfs-export
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Path } from "@/api/common/util/path.js";
import { ZipBuild } from "@/api/common/zip/zip-build.js";
import type { VfsExportedFiles } from "@/api/model/vfs/vfs-io.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

export class VfsExportManager extends BaseManager {
    protected readonly row = "vfsExportManager";

    private get entryRepository() {
        return this.container.get("vfsEntryRepository");
    }

    private get vfsContentRepository() {
        return this.container.get("vfsContentRepository");
    }

    async export(paths: readonly string[]): Promise<Result<VfsExportedFiles, AppError>> {
        const files: Array<{ path: string; relativePath: string; content: string }> = [];
        const directoryPaths: string[] = [];
        const seenFiles = new Set<string>();
        const seenDirectories = new Set<string>();
        const lostPaths = new Set<string>();

        const selectedPaths: string[] = [];
        for (const rawPath of paths) {
            const normalized = Path.normalize(rawPath);
            if (!normalized.ok) {
                return Result.err(normalized.error);
            }
            selectedPaths.push(normalized.value);
        }
        const headers = await this.entryRepository.queryByPaths(selectedPaths);
        if (!headers.ok) {
            return Result.err(headers.error);
        }
        const selectedContentHashes: string[] = [];
        for (const selectedPath of selectedPaths) {
            const header = headers.value.get(selectedPath);
            if (header?.entryKind === "file" && header.contentHash != null && header.contentHash.length > 0) {
                selectedContentHashes.push(header.contentHash);
            }
        }
        let selectedContents = new Map<string, string>();
        if (selectedContentHashes.length > 0) {
            const loaded = await this.vfsContentRepository.queryByHashes(selectedContentHashes);
            if (!loaded.ok) {
                return Result.err(loaded.error);
            }
            selectedContents = loaded.value;
        }

        for (const selectedPath of selectedPaths) {
            const header = headers.value.get(selectedPath);
            if (header == null) {
                return Result.err(new AppError("VFS_NOT_FOUND", { path: selectedPath, detail: `Path not found: ${selectedPath}` }));
            }
            const parent = Path.dirname(selectedPath);
            if (!parent.ok) {
                return Result.err(parent.error);
            }
            let rows: Array<{ path: string; content: string }>;
            if (header.entryKind === "file") {
                if (header.contentHash == null || header.contentHash.length === 0) {
                    lostPaths.add(selectedPath);
                    continue;
                }
                const content = selectedContents.get(header.contentHash);
                if (content === undefined) {
                    lostPaths.add(selectedPath);
                    continue;
                }
                rows = [{ path: selectedPath, content }];
            } else {
                const listed = await this.entryRepository.queryByPrefix(selectedPath);
                if (!listed.ok) {
                    return Result.err(listed.error);
                }
                const listedFiles: Array<{ readonly path: string; readonly contentHash: string }> = [];
                for (const entry of listed.value) {
                    if (entry.entryKind !== "file") {
                        continue;
                    }
                    if (entry.contentHash == null || entry.contentHash.length === 0) {
                        lostPaths.add(entry.path);
                        continue;
                    }
                    listedFiles.push({ path: entry.path, contentHash: entry.contentHash });
                }
                let directoryContents = new Map<string, string>();
                if (listedFiles.length > 0) {
                    const loaded = await this.vfsContentRepository.queryByHashes(listedFiles.map((entry) => entry.contentHash));
                    if (!loaded.ok) {
                        return Result.err(loaded.error);
                    }
                    directoryContents = loaded.value;
                }
                rows = [];
                for (const entry of listedFiles) {
                    const content = directoryContents.get(entry.contentHash);
                    if (content === undefined) {
                        lostPaths.add(entry.path);
                        continue;
                    }
                    rows.push({ path: entry.path, content });
                }
            }
            for (const row of rows) {
                if (seenFiles.has(row.path)) {
                    continue;
                }
                const relative = Path.relative(parent.value, row.path);
                if (!relative.ok) {
                    return Result.err(relative.error);
                }
                seenFiles.add(row.path);
                files.push({ path: row.path, relativePath: relative.value, content: row.content });
            }
            if (header.entryKind === "directory") {
                const listedDirectories = await this.entryRepository.queryByPrefix(selectedPath);
                if (!listedDirectories.ok) {
                    return Result.err(listedDirectories.error);
                }
                for (const entry of listedDirectories.value) {
                    if (entry.entryKind === "directory" && !seenDirectories.has(entry.path)) {
                        seenDirectories.add(entry.path);
                        directoryPaths.push(entry.path);
                    }
                }
            }
        }
        if (lostPaths.size > 0) {
            return Result.err(new AppError("VFS_CONTENT_BLOB_MISSING", { detail: `有 ${lostPaths.size} 个文件的内容无法读取，导出已取消`, lostPaths: [...lostPaths] }));
        }
        return Result.ok({ files, directoryPaths });
    }

    /** 把选中的路径打包成 zip：条目名是相对 baseDirectory 的路径，目录条目以 `/` 结尾；baseDirectory 本身是文件时报 VFS_ZIP_INVALID_PATH。 */
    async exportZip(p: { baseDirectory: string; paths: readonly string[] }): Promise<Result<Uint8Array, AppError>> {
        const exported = await this.export(p.paths);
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
}
