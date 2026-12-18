/**
 * VFS 导出管理器：按选中路径读出文件行与目录绝对路径。
 *
 * 选中的路径先用一次查询判断存在与否、是文件还是目录（条目表，不带正文）；
 * 选中的是目录时用条目仓储一条子树 JOIN 查询取全部文件正文，再取子树目录路径；
 * 选中的是文件时把全部文件路径交给条目仓储按路径 IN 一条连接查询取回正文。
 * 不存在的选中路径返回 VFS_NOT_FOUND，
 * 不静默跳过；同一条目被多次选中只出一次。打 zip 与相对路径换算在服务层做。
 *
 * @module domain/manager/vfs/vfs-export
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Path } from "@/api/common/util/path.js";
import type { VfsExportedFiles } from "@/api/model/vfs/vfs-io.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

export class VfsExportManager extends BaseManager {
    protected readonly row = "vfsExportManager";

    private get entryRepository() {
        return this.container.get("vfsEntryRepository");
    }

    async export(paths: readonly string[]): Promise<Result<VfsExportedFiles, AppError>> {
        const files: Array<{ path: string; relativePath: string; content: string }> = [];
        const directoryPaths: string[] = [];
        const seenFiles = new Set<string>();
        const seenDirectories = new Set<string>();

        const selectedPaths: string[] = [];
        for (const rawPath of paths) {
            const normalized = Path.normalize(rawPath);
            if (!normalized.ok) {
                return Result.err(normalized.error);
            }
            selectedPaths.push(normalized.value);
        }
        const headers = await this.entryRepository.findEntryHeadersByPaths(selectedPaths);
        if (!headers.ok) {
            return Result.err(headers.error);
        }
        const filePaths = selectedPaths.filter((selectedPath) => headers.value.get(selectedPath)?.kind === "file");
        const fileContents = await this.entryRepository.listFileContentsByPaths(filePaths);
        if (!fileContents.ok) {
            return Result.err(fileContents.error);
        }
        const contentByPath = new Map(fileContents.value.map((row) => [row.path, row.content]));

        for (const selectedPath of selectedPaths) {
            const header = headers.value.get(selectedPath);
            if (header == null) {
                return Result.err(new AppError("VFS_NOT_FOUND", { path: selectedPath, detail: `Path not found: ${selectedPath}` }));
            }
            const parent = Path.dirname(selectedPath);
            if (!parent.ok) {
                return Result.err(parent.error);
            }
            let rows: ReadonlyArray<{ path: string; content: string }>;
            if (header.kind === "file") {
                const emptyHash = header.contentHash == null || header.contentHash.length === 0;
                if (emptyHash) {
                    return Result.err(new AppError("VFS_CONTENT_CORRUPT", { detail: "vfs 正文损坏：active 文件 content 与 content_hash 均为 NULL" }));
                }
                const content = contentByPath.get(selectedPath);
                if (content === undefined) {
                    return Result.err(new AppError("VFS_CONTENT_BLOB_MISSING", { detail: `vfs_content_blob 缺失: ${header.contentHash}`, contentHash: header.contentHash }));
                }
                rows = [{ path: selectedPath, content }];
            } else {
                const listed = await this.entryRepository.listFileContentsUnderSubtree(selectedPath);
                if (!listed.ok) {
                    return Result.err(listed.error);
                }
                rows = listed.value;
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
            if (header.kind === "directory") {
                const listedDirectories = await this.entryRepository.listDirectoryPathsUnderPrefix(selectedPath);
                if (!listedDirectories.ok) {
                    return Result.err(listedDirectories.error);
                }
                for (const directoryPath of listedDirectories.value) {
                    if (seenDirectories.has(directoryPath)) {
                        continue;
                    }
                    seenDirectories.add(directoryPath);
                    directoryPaths.push(directoryPath);
                }
            }
        }
        return Result.ok({ files, directoryPaths });
    }
}
