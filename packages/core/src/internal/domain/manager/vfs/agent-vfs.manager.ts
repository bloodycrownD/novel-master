/**
 * 智能体会话的受限 VFS 视图：先按可见前缀查路径，再转给容器里的 VfsManager；
 * 列表 / glob / grep 结果也按同一范围过滤。
 *
 * 读口径宽（自身命中前缀，或是前缀的祖先——父链目录可导航）；写口径严（只认自身命中
 * 前缀，不能是前缀的祖先——祖先放行会删穿兄弟会话与项目整树）。前缀比对前先
 * `Path.normalize` 消解 `..`。
 *
 * @module domain/manager/vfs/agent-vfs
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { Path } from "@/api/common/path.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import type { VfsBatchMoveOutcome, VfsEntryMeta } from "@/api/model/vfs/vfs-entry-meta.js";
import type { VfsGrepMatch, VfsGrepOptions, VfsReadResult } from "@/api/model/vfs/vfs-reading.js";
import type { VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";

type AgentVfsAccess = "read" | "write";

export class AgentVfsManager {
    private readonly prefixes: readonly string[];

    constructor(allowedPaths: readonly string[]) {
        const prefixes: string[] = [];
        for (const prefix of allowedPaths) {
            const normalized = Path.normalize(prefix);
            if (normalized.ok) {
                prefixes.push(normalized.value);
            }
        }
        this.prefixes = prefixes;
    }

    /** 会话可见的绝对路径前缀集合：本会话子树（含 meta 与 workplace）+ 项目与全局的 meta / workplace。 */
    // nm-style: keep-public — 会话可见范围前缀生成入口，run-agent-turn 主装配点调用（静态成员按名计数不可见）。
    static sessionAllowedPaths(projectId: string, sessionId: string): readonly string[] {
        return [VfsRoots.sessionRoot(projectId, sessionId), VfsRoots.projectMeta(projectId), VfsRoots.projectWorkplace(projectId), VfsRoots.globalMeta(), VfsRoots.globalWorkplace()];
    }

    private get inner(): VfsManager {
        return CoreContainer.get("vfsManager");
    }

    private allowsNormalized(path: string, kind: AgentVfsAccess): boolean {
        return kind === "write" ? this.prefixes.some((prefix) => Path.hasPrefix(path, prefix)) : this.prefixes.some((prefix) => Path.hasPrefix(path, prefix) || Path.hasPrefix(prefix, path));
    }

    private allows(path: string, kind: AgentVfsAccess): boolean {
        const resolved = Path.normalize(path);
        return resolved.ok && this.allowsNormalized(resolved.value, kind);
    }

    private require(path: string, kind: AgentVfsAccess): Result<string, AppError> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) {
            return Result.err(resolved.error);
        }
        if (!this.allowsNormalized(resolved.value, kind)) {
            return Result.err(new AppError("VFS_FORBIDDEN", { path: resolved.value, detail: `Path outside allowed scope: ${resolved.value}` }));
        }
        return resolved;
    }

    async ls(path: string): Promise<Result<VfsEntryMeta[], AppError>> {
        const resolved = this.require(path, "read");
        if (!resolved.ok) {
            return Result.err(resolved.error);
        }
        const entries = await this.inner.ls(resolved.value);
        if (!entries.ok) {
            return entries;
        }
        return Result.ok(entries.value.filter((entry) => this.allowsNormalized(entry.path, entry.kind === "directory" ? "read" : "write")));
    }

    async tree(path: string): Promise<Result<VfsEntryMeta[], AppError>> {
        const resolved = this.require(path, "read");
        if (!resolved.ok) {
            return Result.err(resolved.error);
        }
        const entries = await this.inner.tree(resolved.value);
        if (!entries.ok) {
            return entries;
        }
        return Result.ok(entries.value.filter((entry) => this.allowsNormalized(entry.path, entry.kind === "directory" ? "read" : "write")));
    }

    async read(path: string): Promise<Result<VfsReadResult, AppError>> {
        const resolved = this.require(path, "read");
        if (!resolved.ok) {
            return Result.err(resolved.error);
        }
        return this.inner.read(resolved.value);
    }

    async write(path: string, content: string): Promise<Result<void, AppError>> {
        const resolved = this.require(path, "write");
        if (!resolved.ok) {
            return Result.err(resolved.error);
        }
        return this.inner.write(resolved.value, content);
    }

    async edit(path: string, oldString: string, newString: string, options?: { replaceAll?: boolean }): Promise<Result<{ replacements: number }, AppError>> {
        const resolved = this.require(path, "write");
        if (!resolved.ok) {
            return Result.err(resolved.error);
        }
        return this.inner.edit(resolved.value, oldString, newString, options);
    }

    async mkdir(path: string): Promise<Result<void, AppError>> {
        const resolved = this.require(path, "write");
        if (!resolved.ok) {
            return Result.err(resolved.error);
        }
        return this.inner.mkdir(resolved.value);
    }

    async ensureDir(path: string): Promise<Result<void, AppError>> {
        const resolved = this.require(path, "write");
        if (!resolved.ok) {
            return Result.err(resolved.error);
        }
        return this.inner.ensureDir(resolved.value);
    }

    async rm(path: string, options?: { readonly recursive?: boolean }): Promise<Result<void, AppError>> {
        const resolved = this.require(path, "write");
        if (!resolved.ok) {
            return Result.err(resolved.error);
        }
        return this.inner.rm(resolved.value, { ...options, source: "agent" });
    }

    async mv(from: string, to: string): Promise<Result<void, AppError>>;
    async mv(paths: readonly string[], targetDir: string): Promise<Result<VfsBatchMoveOutcome, AppError>>;
    async mv(from: string | readonly string[], to: string): Promise<Result<void | VfsBatchMoveOutcome, AppError>> {
        if (typeof from !== "string") {
            const resolvedPaths: string[] = [];
            for (const source of from) {
                const sourceResolved = this.require(source, "write");
                if (!sourceResolved.ok) {
                    return Result.err(sourceResolved.error);
                }
                resolvedPaths.push(sourceResolved.value);
            }
            const toResolved = this.require(to, "write");
            if (!toResolved.ok) {
                return Result.err(toResolved.error);
            }
            return this.inner.mv(resolvedPaths, toResolved.value);
        }
        const fromResolved = this.require(from, "write");
        if (!fromResolved.ok) {
            return Result.err(fromResolved.error);
        }
        const toResolved = this.require(to, "write");
        if (!toResolved.ok) {
            return Result.err(toResolved.error);
        }
        return this.inner.mv(fromResolved.value, toResolved.value);
    }

    async cp(from: string, to: string): Promise<Result<void, AppError>> {
        const fromResolved = this.require(from, "write");
        if (!fromResolved.ok) {
            return Result.err(fromResolved.error);
        }
        const toResolved = this.require(to, "write");
        if (!toResolved.ok) {
            return Result.err(toResolved.error);
        }
        return this.inner.cp(fromResolved.value, toResolved.value);
    }

    async glob(pattern: string, options?: { cwd?: string }): Promise<Result<string[], AppError>> {
        let nextOptions = options;
        if (options?.cwd != null) {
            const cwdResolved = this.require(options.cwd, "read");
            if (!cwdResolved.ok) {
                return Result.err(cwdResolved.error);
            }
            nextOptions = { ...options, cwd: cwdResolved.value };
        }
        const paths = await this.inner.glob(pattern, nextOptions);
        if (!paths.ok) {
            return paths;
        }
        return Result.ok(paths.value.filter((path) => this.allows(path, "read")));
    }

    async grep(pattern: string, options?: VfsGrepOptions): Promise<Result<VfsGrepMatch[], AppError>> {
        let nextOptions = options;
        if (options?.pathPrefix != null) {
            const prefixResolved = this.require(options.pathPrefix, "read");
            if (!prefixResolved.ok) {
                return Result.err(prefixResolved.error);
            }
            nextOptions = { ...options, pathPrefix: prefixResolved.value };
        }
        const matches = await this.inner.grep(pattern, nextOptions);
        if (!matches.ok) {
            return matches;
        }
        return Result.ok(matches.value.filter((match) => this.allows(match.path, "write")));
    }
}
