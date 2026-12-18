/**
 * 文件历史视图服务：按显示口径把 stat 的原始版本序列合并（相邻同内容 active
 * 版本合并为一组，组代表保留最新版本；墓碑不参与合并）。
 *
 * @module api/service/vfs/impl/file-history.service
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { FileHistoryEntry } from "@/api/model/vfs/file-history-entry.js";
import type { VfsVersionMeta } from "@/api/model/vfs/vfs-entry-meta.js";
import type { VfsFileHistoryService } from "../port/vfs-file-history.port.js";

/** 文件历史服务：listHistory / restoreToVersion，两端经 `fileHistoryService` 行取用。 */
export class FileHistoryService implements VfsFileHistoryService {
    private get vfsVersionManager() { return CoreContainer.get("vfsVersionManager"); }

    async listHistory(path: string): Promise<Result<readonly FileHistoryEntry[], AppError>> {
        const stat = await this.vfsVersionManager.stat(path);
        if (stat.ok) {
            const headVersion = stat.value.live && stat.value.kind === "file" ? stat.value.current.version : 0;
            const groups: { readonly first: number; readonly last: number; readonly row: VfsVersionMeta }[] = [];
            for (const row of stat.value.versions) {
                const prev = groups.at(-1);
                if (prev != null && !row.deleted && !prev.row.deleted && row.contentHash != null && row.contentHash === prev.row.contentHash) {
                    groups[groups.length - 1] = { first: prev.first, last: row.version, row };
                    continue;
                }
                groups.push({ first: row.version, last: row.version, row });
            }
            return Result.ok(groups.map((group) => ({ version: group.row.version, mtimeMs: group.row.mtimeMs, source: group.row.source, status: group.row.deleted ? "deleted" : "active", isCurrent: headVersion >= group.first && headVersion <= group.last })));
        }
        return stat.error.key === "VFS_NOT_FOUND" ? Result.ok([]) : Result.err(stat.error);
    }

    /** 还原是一次新的保存：读出那一版的内容，按用户保存写入并记一版。选的是删除记录时取它之前最近一个有效版本的内容。 */
    async restoreToVersion(path: string, version: number): Promise<Result<{ restoredVersion: number }, AppError>> {
        const stat = await this.vfsVersionManager.stat(path);
        if (!stat.ok) {
            return Result.err(stat.error);
        }
        let target = version;
        if (stat.value.versions.find((row) => row.version === version)?.deleted) {
            const previous = stat.value.versions.filter((row) => row.version < version && !row.deleted).at(-1);
            if (previous == null) {
                return Result.err(new AppError("VFS_NOT_FOUND", { path, detail: `no active revision before tombstone to restore: ${path}@${version}` }));
            }
            target = previous.version;
        }
        const read = await this.vfsVersionManager.readVersion(path, target);
        if (!read.ok) {
            return Result.err(read.error);
        }
        const written = await CoreContainer.get("vfsManager").write(path, read.value.content);
        if (!written.ok) {
            return Result.err(written.error);
        }
        const recorded = await this.vfsVersionManager.record([path], "user", "valid");
        if (!recorded.ok) {
            return Result.err(recorded.error);
        }
        return Result.ok({ restoredVersion: recorded.value[0]! });
    }
}
