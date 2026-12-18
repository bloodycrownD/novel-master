/**
 * 路径范围校验器：回答「这个路径智能体能不能碰」。
 *
 * 读口径宽——自身命中任一前缀，或是前缀的祖先（父链目录可导航）；写口径严——只认自身
 * 命中前缀，祖先放行会删穿兄弟会话与项目整树。比对前先 `Path.normalize` 消解 `..`。
 * 前缀集合传 `undefined` 表示不限制。全仓只在这一处判断范围。
 *
 * @module domain/component/vfs/vfs-path-scope
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Path } from "@/api/common/util/path.js";
import type { VfsEntryMeta } from "@/api/model/vfs/vfs-entry-meta.js";
import type { VfsReadResult } from "@/api/model/vfs/vfs-reading.js";

/** 访问种类：读（宽口径）/ 写（严口径）。 */
export type VfsPathAccess = "read" | "write";

/** 允许访问的绝对路径前缀集合；`undefined` 表示不限制。 */
export type VfsPathPrefixes = readonly string[] | undefined;

type VfsReadSource = { read(path: string): Promise<Result<VfsReadResult, AppError>> };
type VfsListSource = { ls(path: string): Promise<Result<VfsEntryMeta[], AppError>> };

export const VfsPathScopePolicy = {
    /** 路径在范围内时返回规范化后的路径；规范化失败原样交还那个错，越界返回 VFS_FORBIDDEN。 */
    check(path: string, access: VfsPathAccess, prefixes: VfsPathPrefixes): Result<string, AppError> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) {
            return Result.err(resolved.error);
        }
        if (VfsPathScopePolicy.allows(resolved.value, access, prefixes)) {
            return resolved;
        }
        return Result.err(new AppError("VFS_FORBIDDEN", { path: resolved.value, detail: `Path outside allowed scope: ${resolved.value}` }));
    },

    /** 路径是否在范围内；规范化失败按越界算。 */
    allows(path: string, access: VfsPathAccess, prefixes: VfsPathPrefixes): boolean {
        const resolved = Path.normalize(path);
        if (prefixes !== undefined && resolved.ok) {
            for (const prefix of prefixes) {
                const normalized = Path.normalize(prefix);
                if (!normalized.ok) {
                    continue;
                }
                if (Path.hasPrefix(resolved.value, normalized.value)) {
                    return true;
                }
                if (access === "read" && Path.hasPrefix(normalized.value, resolved.value)) {
                    return true;
                }
            }
            return false;
        }
        return prefixes === undefined;
    },

    /** 列表 / 树的结果按范围过滤：目录走读口径（祖先目录可见），其余条目走写口径。 */
    filterEntries<T extends VfsEntryMeta>(entries: readonly T[], prefixes: VfsPathPrefixes): T[] {
        return entries.filter((entry) => VfsPathScopePolicy.allows(entry.path, entry.kind === "directory" ? "read" : "write", prefixes));
    },

    /** 读范围内的单个文件：先按读口径校验，再交给传入的读口。 */
    async readText(vfs: VfsReadSource, path: string, prefixes: VfsPathPrefixes): Promise<Result<VfsReadResult, AppError>> {
        const resolved = VfsPathScopePolicy.check(path, "read", prefixes);
        if (!resolved.ok) {
            return Result.err(resolved.error);
        }
        return vfs.read(resolved.value);
    },

    /** 列范围内的目录：先按读口径校验，再交给传入的列口，结果按范围过滤。 */
    async listEntries(vfs: VfsListSource, path: string, prefixes: VfsPathPrefixes): Promise<Result<VfsEntryMeta[], AppError>> {
        const resolved = VfsPathScopePolicy.check(path, "read", prefixes);
        if (!resolved.ok) {
            return Result.err(resolved.error);
        }
        const entries = await vfs.ls(resolved.value);
        if (!entries.ok) {
            return Result.err(entries.error);
        }
        return Result.ok(VfsPathScopePolicy.filterEntries(entries.value, prefixes));
    },
} as const;
