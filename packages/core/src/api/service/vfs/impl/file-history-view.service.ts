/**
 * 文件历史视图服务：按显示口径把 stat 的原始版本序列合并（相邻同内容 active
 * 版本合并为一组，组代表保留最新版本；墓碑不参与合并）。
 *
 * @module api/service/vfs/impl/file-history-view.service
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { FileHistoryEntry } from "@/api/model/vfs/file-history-entry.js";
import type { VfsVersionMeta } from "@/api/model/vfs/vfs-entry-meta.js";
import type { VfsFileHistoryBound } from "../port/file-history.port.js";

/** 文件历史绑定面（方法名与返回形状保持不变，两端仍在用）。 */
export class FileHistoryView implements VfsFileHistoryBound {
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

    async restoreToVersion(path: string, version: number): Promise<Result<{ restoredVersion: number }, AppError>> {
        const restored = await this.vfsVersionManager.revert(path, version);
        if (!restored.ok) return Result.err(restored.error);
        return Result.ok({ restoredVersion: restored.value.version });
    }
}
