/**
 * 按允许前缀集合过滤的 VFS 服务（spec §3.3「可见性过滤是唯一实现点」）。
 *
 * 包一层 raw 单树服务，六个文件工具的 `ctx.vfs` 注入的都是本服务，工具自身
 * 不写任何边界判断。语义：
 * - 单路径读（read/list/glob/grep）越界报 `VFS_FORBIDDEN`，宽口径（自身命中
 *   前缀 ∪ 祖先链）——父链目录可导航（spec §3.3 目录行细则）；祖先必为目录行，
 *   读落到祖先只会得到目录行 / VFS_IS_DIRECTORY，不泄漏文件内容；
 * - 单路径突变（write/mkdir/replace/delete/hardDelete/resetHeadToVersion/
 *   rename）越界报 `VFS_FORBIDDEN`，严格口径（只认自身命中前缀）——祖先链
 *   放行只服务读导航，不得落成突变入口：fs rm 对目录自动递归删除，祖先目录
 *   在 inner 没有「目录冲突」可兜，宽口径放行会让 `rm /projects` 把兄弟会话
 *   与项目整树删穿（独立复审实证，2026-12-05）；
 * - list/glob/grep 的结果先过滤再返回——目录行在其自身命中前缀或其子树存在
 *   命中条目时保留（父节点可见），文件行按前缀严格过滤（叶子互不可见）；
 * - 前缀比对前先 `Path.normalize` 消解 `..` 段，逃逸路径按规范化结果判定。
 *
 * @module service/vfs/impl/filtering-vfs.service
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { Path } from "@/api/common/path.js";
import type { VfsContentSize, VfsGrepMatch, VfsGrepOptions, VfsListEntry, VfsReadResult, VfsService, VfsListServiceOptions } from "@/internal/domain/model/vfs/vfs-service.js";

/** delete 的 options 类型从端口派生（ruleScope 形态跟随端口，不直接引过渡符号）。 */
type VfsDeleteOptions = Parameters<VfsService["delete"]>[1];

export class FilteringVfsService implements VfsService {
    constructor(private readonly inner: VfsService, private readonly allowedPaths: readonly string[]) {}

    /**
   * 读口径可见性：自身命中任一前缀，或是任一前缀的祖先链（父节点可见，
   * PRD「叶子互不可见，但都看得见父节点」）。根 `/` 是一切前缀的祖先，恒可见。
   * 只服务读导航；突变走严格口径（只认自身命中前缀，见 requireOwn）。
   */
    private isVisiblePath(path: string): boolean {
        return this.allowedPaths.some((prefix) => Path.hasPrefix(path, prefix)) || this.allowedPaths.some((prefix) => Path.hasPrefix(prefix, path));
    }

    /**
   * 入参规范化 + 可见性闸：先 `Path.normalize` 消解 `..`（越根报
   * VFS_INVALID_PATH），规范化结果不在范围内报 `VFS_FORBIDDEN`。
   */
    private requireVisible(rawPath: string): Result<string, AppError> {
        const resolved = Path.normalize(rawPath);
        if (!resolved.ok) return resolved;
        if (!this.isVisiblePath(resolved.value)) {
            return Result.err(new AppError("VFS_FORBIDDEN", {path: resolved.value, detail: `Path outside allowed scope: ${resolved.value}`}));
        }
        return resolved;
    }

    /**
     * 突变单路径闸：normalize + 严格口径，越界报 `VFS_FORBIDDEN`。
     * 突变只认自身命中任一前缀、祖先链不放行（见类注释的 rm 递归删除）。
     */
    private requireOwn(rawPath: string): Result<string, AppError> {
        const resolved = Path.normalize(rawPath);
        if (!resolved.ok) return resolved;
        if (!this.allowedPaths.some((prefix) => Path.hasPrefix(resolved.value, prefix))) {
            return Result.err(new AppError("VFS_FORBIDDEN", {path: resolved.value, detail: `Path outside allowed scope: ${resolved.value}`}));
        }
        return resolved;
    }

    async list(dir: string, options?: VfsListServiceOptions): Promise<Result<VfsListEntry[], AppError>> {
        const dirRes = this.requireVisible(dir);
        if (!dirRes.ok) return Result.err(dirRes.error);
        const entries = await this.inner.list(dirRes.value, options);
        if (!entries.ok) return entries;
        // 条目过滤（spec §3.3 目录行过滤细则）：目录行宽口径（isVisiblePath，父链可见），
        // 文件行按前缀严格过滤。
        return Result.ok(entries.value.filter((entry) => entry.kind === "directory" ? this.isVisiblePath(entry.path) : this.allowedPaths.some((prefix) => Path.hasPrefix(entry.path, prefix))));
    }

    /** 纯换算不涉可见性：直接走 `Path.relative`（与 inner 实现同口径）。 */
    relativePath(path: string, base: string): Result<string, AppError> {
        return Path.relative(base, path);
    }

    async mkdir(path: string): Promise<Result<void, AppError>> {
        const pathRes = this.requireOwn(path);
        if (!pathRes.ok) return Result.err(pathRes.error);
        return this.inner.mkdir(pathRes.value);
    }

    async read(path: string): Promise<Result<VfsReadResult, AppError>> {
        const pathRes = this.requireVisible(path);
        if (!pathRes.ok) return Result.err(pathRes.error);
        return this.inner.read(pathRes.value);
    }

    async findContentSize(path: string): Promise<Result<VfsContentSize | null, AppError>> {
        const pathRes = this.requireVisible(path);
        if (!pathRes.ok) return Result.err(pathRes.error);
        return this.inner.findContentSize(pathRes.value);
    }

    async write(path: string, content: string): Promise<Result<{ version: number }, AppError>> {
        const pathRes = this.requireOwn(path);
        if (!pathRes.ok) return Result.err(pathRes.error);
        return this.inner.write(pathRes.value, content);
    }

    async replace(path: string, oldString: string, newString: string, options?: { replaceAll?: boolean }): Promise<Result<{ version: number; replacements: number }, AppError>> {
        const pathRes = this.requireOwn(path);
        if (!pathRes.ok) return Result.err(pathRes.error);
        return this.inner.replace(pathRes.value, oldString, newString, options);
    }

    async glob(pattern: string, options?: { cwd?: string }): Promise<Result<string[], AppError>> {
        let cwd = options?.cwd;
        if (cwd != null) {
            const cwdRes = this.requireVisible(cwd);
            if (!cwdRes.ok) return Result.err(cwdRes.error);
            cwd = cwdRes.value;
        }
        const paths = await this.inner.glob(pattern, cwd == null ? options : {...options, cwd});
        if (!paths.ok) return paths;
        // glob 结果含目录行（`**/*` 同样匹配目录），按单路径宽口径过滤。
        return Result.ok(paths.value.filter((entryPath) => this.isVisiblePath(entryPath)));
    }

    async grep(pattern: string, options?: VfsGrepOptions): Promise<Result<VfsGrepMatch[], AppError>> {
        let nextOptions = options;
        if (options?.pathPrefix != null) {
            const prefixRes = this.requireVisible(options.pathPrefix);
            if (!prefixRes.ok) return Result.err(prefixRes.error);
            nextOptions = {...options, pathPrefix: prefixRes.value};
        }
        const matches = await this.inner.grep(pattern, nextOptions);
        if (!matches.ok) return matches;
        // 命中行都来自文件内容，按文件行严格口径过滤。
        return Result.ok(matches.value.filter((match) => this.allowedPaths.some((prefix) => Path.hasPrefix(match.path, prefix))));
    }

    async delete(path: string, options?: VfsDeleteOptions): Promise<Result<void, AppError>> {
        const pathRes = this.requireOwn(path);
        if (!pathRes.ok) return Result.err(pathRes.error);
        return this.inner.delete(pathRes.value, options);
    }

    async resetHeadToVersion(path: string, version: number): Promise<Result<void, AppError>> {
        const pathRes = this.requireOwn(path);
        if (!pathRes.ok) return Result.err(pathRes.error);
        return this.inner.resetHeadToVersion(pathRes.value, version);
    }

    async hardDelete(path: string, options?: { recursive?: boolean }): Promise<Result<void, AppError>> {
        const pathRes = this.requireOwn(path);
        if (!pathRes.ok) return Result.err(pathRes.error);
        return this.inner.hardDelete(pathRes.value, options);
    }

    async renamePath(from: string, to: string, options?: { overwrite?: boolean }): Promise<Result<void, AppError>> {
        const fromRes = this.requireOwn(from);
        if (!fromRes.ok) return Result.err(fromRes.error);
        const toRes = this.requireOwn(to);
        if (!toRes.ok) return Result.err(toRes.error);
        return this.inner.renamePath(fromRes.value, toRes.value, options);
    }

    async renamePrefix(oldDir: string, newDir: string): Promise<Result<void, AppError>> {
        const fromRes = this.requireOwn(oldDir);
        if (!fromRes.ok) return Result.err(fromRes.error);
        const toRes = this.requireOwn(newDir);
        if (!toRes.ok) return Result.err(toRes.error);
        return this.inner.renamePrefix(fromRes.value, toRes.value);
    }
}
