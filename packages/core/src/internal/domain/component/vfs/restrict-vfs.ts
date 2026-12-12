/**
 * 按允许前缀集合过滤的 VFS 零件（原 manager/vfs/filtering-vfs.manager.ts 的
 * FilteringVfsService，经负责人 2026-12-13 口径归位 component/vfs）。
 *
 * 无状态适配器，按调用现造，不属于登记表：inner 与 allowedPaths 都是这一次运行
 * 才知道的值（每次 agent run 各造一份包装），没有依赖、没有业务编排，登记行放不下
 * （每 run 的 inner 实例不同），构造函数清空也放不下——收成 `restrictVfs` 函数，
 * 逐方法转调原类逻辑，行为一行不变。两个生产装配点在 run-agent-turn
 * （`restrictVfs(this.vfs(), allowedPaths)`），产物照旧作为 ctx.vfs 满足
 * {@link VfsService} 接口被文件工具消费。
 *
 * 语义（spec §3.3「可见性过滤是唯一实现点」，与搬入前逐字一致）：
 * - 单路径读（read/list/glob/grep）越界报 `VFS_FORBIDDEN`，宽口径（自身命中
 *   前缀 ∪ 祖先链）——父链目录可导航（spec §3.3 目录行细则）；祖先必为目录行，
 *   读落到祖先只会得到目录行 / VFS_IS_DIRECTORY，不泄漏文件内容；
 * - 单路径突变（write/mkdir/replace/delete/hardDelete/resetHeadToVersion/
 *   rename）越界报 `VFS_FORBIDDEN`，严格口径（只认自身命中前缀）——祖先链
 *   放行只服务读导航，不得落成突变入口：fs rm 对目录自动递归删除，祖先目录
 *   在 inner 没有「目录冲突」可兜，宽口径放行会让 `rm /projects` 把兄弟会话
 *   与项目整树删穿；
 * - list/glob/grep 的结果先过滤再返回——目录行在其自身命中前缀或其子树存在
 *   命中条目时保留（父节点可见），文件行按前缀严格过滤（叶子互不可见）；
 * - 前缀比对前先 `Path.normalize` 消解 `..` 段，逃逸路径按规范化结果判定。
 *
 * @module component/vfs/restrict-vfs
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { Path } from "@/api/common/path.js";
import type { VfsContentSize, VfsGrepMatch, VfsGrepOptions, VfsListEntry, VfsReadResult, VfsService, VfsListServiceOptions } from "@/internal/domain/model/vfs/vfs-service.js";

/** delete 的 options 类型从端口派生（ruleScope 形态跟随端口，不直接引过渡符号）。 */
type VfsDeleteOptions = Parameters<VfsService["delete"]>[1];

/** 读口径可见性：自身命中任一前缀，或是任一前缀的祖先链（父节点可见，PRD「叶子互不可见，但都看得见父节点」）。根 `/` 是一切前缀的祖先，恒可见。只服务读导航；突变走严格口径（只认自身命中前缀）。 */
function isVisiblePath(allowedPaths: readonly string[], path: string): boolean {
    return allowedPaths.some((prefix) => Path.hasPrefix(path, prefix)) || allowedPaths.some((prefix) => Path.hasPrefix(prefix, path));
}

/** 入参规范化 + 可见性闸：先 `Path.normalize` 消解 `..`（越根报 VFS_INVALID_PATH），规范化结果不在范围内报 `VFS_FORBIDDEN`。 */
function requireVisible(allowedPaths: readonly string[], rawPath: string): Result<string, AppError> {
    const resolved = Path.normalize(rawPath);
    if (!resolved.ok) return resolved;
    if (!isVisiblePath(allowedPaths, resolved.value)) {
        return Result.err(new AppError("VFS_FORBIDDEN", {path: resolved.value, detail: `Path outside allowed scope: ${resolved.value}`}));
    }
    return resolved;
}

/** 突变单路径闸：normalize + 严格口径，越界报 `VFS_FORBIDDEN`。突变只认自身命中任一前缀、祖先链不放行（见模块头注释的 rm 递归删除）。 */
function requireOwn(allowedPaths: readonly string[], rawPath: string): Result<string, AppError> {
    const resolved = Path.normalize(rawPath);
    if (!resolved.ok) return resolved;
    if (!allowedPaths.some((prefix) => Path.hasPrefix(resolved.value, prefix))) {
        return Result.err(new AppError("VFS_FORBIDDEN", {path: resolved.value, detail: `Path outside allowed scope: ${resolved.value}`}));
    }
    return resolved;
}

/** 把一个 raw 单树 VFS 服务限制在允许前缀集合内（返回对象逐方法转调，与原 FilteringVfsService 同逻辑）。 */
export function restrictVfs(inner: VfsService, allowedPaths: readonly string[]): VfsService {
    return {
        async list(dir: string, options?: VfsListServiceOptions): Promise<Result<VfsListEntry[], AppError>> {
            const dirRes = requireVisible(allowedPaths, dir);
            if (!dirRes.ok) return Result.err(dirRes.error);
            const entries = await inner.list(dirRes.value, options);
            if (!entries.ok) return entries;
            // 条目过滤（spec §3.3 目录行过滤细则）：目录行宽口径（isVisiblePath，父链可见），
            // 文件行按前缀严格过滤。
            return Result.ok(entries.value.filter((entry) => entry.kind === "directory" ? isVisiblePath(allowedPaths, entry.path) : allowedPaths.some((prefix) => Path.hasPrefix(entry.path, prefix))));
        },
        // 纯换算不涉可见性：直接走 `Path.relative`（与 inner 实现同口径）。
        relativePath(path: string, base: string): Result<string, AppError> {
            return Path.relative(base, path);
        },
        async mkdir(path: string): Promise<Result<void, AppError>> {
            const pathRes = requireOwn(allowedPaths, path);
            if (!pathRes.ok) return Result.err(pathRes.error);
            return inner.mkdir(pathRes.value);
        },
        async read(path: string): Promise<Result<VfsReadResult, AppError>> {
            const pathRes = requireVisible(allowedPaths, path);
            if (!pathRes.ok) return Result.err(pathRes.error);
            return inner.read(pathRes.value);
        },
        async findContentSize(path: string): Promise<Result<VfsContentSize | null, AppError>> {
            const pathRes = requireVisible(allowedPaths, path);
            if (!pathRes.ok) return Result.err(pathRes.error);
            return inner.findContentSize(pathRes.value);
        },
        async write(path: string, content: string): Promise<Result<{ version: number }, AppError>> {
            const pathRes = requireOwn(allowedPaths, path);
            if (!pathRes.ok) return Result.err(pathRes.error);
            return inner.write(pathRes.value, content);
        },
        async replace(path: string, oldString: string, newString: string, options?: { replaceAll?: boolean }): Promise<Result<{ version: number; replacements: number }, AppError>> {
            const pathRes = requireOwn(allowedPaths, path);
            if (!pathRes.ok) return Result.err(pathRes.error);
            return inner.replace(pathRes.value, oldString, newString, options);
        },
        async glob(pattern: string, options?: { cwd?: string }): Promise<Result<string[], AppError>> {
            let cwd = options?.cwd;
            if (cwd != null) {
                const cwdRes = requireVisible(allowedPaths, cwd);
                if (!cwdRes.ok) return Result.err(cwdRes.error);
                cwd = cwdRes.value;
            }
            const paths = await inner.glob(pattern, cwd == null ? options : {...options, cwd});
            if (!paths.ok) return paths;
            // glob 结果含目录行（`**/*` 同样匹配目录），按单路径宽口径过滤。
            return Result.ok(paths.value.filter((entryPath) => isVisiblePath(allowedPaths, entryPath)));
        },
        async grep(pattern: string, options?: VfsGrepOptions): Promise<Result<VfsGrepMatch[], AppError>> {
            let nextOptions = options;
            if (options?.pathPrefix != null) {
                const prefixRes = requireVisible(allowedPaths, options.pathPrefix);
                if (!prefixRes.ok) return Result.err(prefixRes.error);
                nextOptions = {...options, pathPrefix: prefixRes.value};
            }
            const matches = await inner.grep(pattern, nextOptions);
            if (!matches.ok) return matches;
            // 命中行都来自文件内容，按文件行严格口径过滤。
            return Result.ok(matches.value.filter((match) => allowedPaths.some((prefix) => Path.hasPrefix(match.path, prefix))));
        },
        async delete(path: string, options?: VfsDeleteOptions): Promise<Result<void, AppError>> {
            const pathRes = requireOwn(allowedPaths, path);
            if (!pathRes.ok) return Result.err(pathRes.error);
            return inner.delete(pathRes.value, options);
        },
        async resetHeadToVersion(path: string, version: number): Promise<Result<void, AppError>> {
            const pathRes = requireOwn(allowedPaths, path);
            if (!pathRes.ok) return Result.err(pathRes.error);
            return inner.resetHeadToVersion(pathRes.value, version);
        },
        async hardDelete(path: string, options?: { recursive?: boolean }): Promise<Result<void, AppError>> {
            const pathRes = requireOwn(allowedPaths, path);
            if (!pathRes.ok) return Result.err(pathRes.error);
            return inner.hardDelete(pathRes.value, options);
        },
        async renamePath(from: string, to: string, options?: { overwrite?: boolean }): Promise<Result<void, AppError>> {
            const fromRes = requireOwn(allowedPaths, from);
            if (!fromRes.ok) return Result.err(fromRes.error);
            const toRes = requireOwn(allowedPaths, to);
            if (!toRes.ok) return Result.err(toRes.error);
            return inner.renamePath(fromRes.value, toRes.value, options);
        },
        async renamePrefix(oldDir: string, newDir: string): Promise<Result<void, AppError>> {
            const fromRes = requireOwn(allowedPaths, oldDir);
            if (!fromRes.ok) return Result.err(fromRes.error);
            const toRes = requireOwn(allowedPaths, newDir);
            if (!toRes.ok) return Result.err(toRes.error);
            return inner.renamePrefix(fromRes.value, toRes.value);
        },
    };
}
