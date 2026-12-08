/**
 * Default VFS application service implementation（统一路径模型的唯一树服务）。
 *
 * 实现 {@link VfsService}（入参即全树绝对路径）；`resetHeadToVersion` 维持
 * unsupported 失败（无 revision 层），生产 wiring 走 RevisionAwareVfsService；
 * `hardDelete` 维持走 `delete`；`renamePath` / `renamePrefix` 失败 unsupported。
 *
 * @module domain/manager/vfs/vfs.service
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { ParentDirs } from "@/internal/domain/manager/vfs/ensure-parent-dirs.manager.js";
import { EntryNameValidator } from "@/internal/domain/component/vfs/validate-entry-name.js";
import type { VfsEntryRepository } from "@/internal/domain/repo/vfs/port/vfs-entry.port.js";
import type { VfsContentSize } from "@/internal/domain/model/vfs/vfs-content-size.js";
import { ReplaceResult } from "@/internal/domain/component/vfs/compute-replace-result.js";
import { Path } from "@/api/common/path.js";
import { GlobMatch } from "@/internal/domain/component/vfs/glob-match.js";
import type { VfsGrepMatch, VfsGrepOptions, VfsListEntry, VfsReadResult, VfsService, VfsListServiceOptions } from "@/internal/domain/model/vfs/vfs-service.js";
import { VfsGrep } from "@/internal/domain/component/vfs/vfs-grep.js";

/**
 * VFS service delegating persistence to {@link VfsEntryRepository}.
 */
export class VfsManager implements VfsService {
    constructor(private readonly repo: VfsEntryRepository) {}

    async list(dir: string, options?: VfsListServiceOptions): Promise<Result<VfsListEntry[], AppError>> {
        const resolved = Path.normalize(dir);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        const entries = await this.repo.list(normalized, options);
        if (!entries.ok) return entries;
        // 统一路径模型下除根 `/` 外每层都是真实目录行（根行由 bootstrap 种子段 /
        // 迁移体补种）：非根目录无行且无子项即不存在。
        if (normalized !== "/") {
            const entry = await this.repo.findByPath(normalized);
            if (!entry.ok) return Result.err(entry.error);
            if (entry.value == null && entries.value.length === 0) {
                return Result.err(new AppError("VFS_NOT_FOUND", {path: normalized, detail: `Path not found: ${normalized}`}));
            }
        }
        // relativePath 参照点：缺省 = dir（仓储已按 dir 填）；显式 relativeTo ≠ dir 时重算。
        const relativeTo = options?.relativeTo;
        if (relativeTo == null || relativeTo === normalized) {
            return Result.ok(entries.value);
        }
        const base = Path.normalize(relativeTo);
        if (!base.ok) return Result.err(base.error);
        const remapped: VfsListEntry[] = [];
        for (const entry of entries.value) {
            const relative = Path.relative(base.value, entry.path);
            if (!relative.ok) return Result.err(relative.error);
            remapped.push({...entry, relativePath: relative.value});
        }
        return Result.ok(remapped);
    }

    relativePath(path: string, base: string): Result<string, AppError> {
        return Path.relative(base, path);
    }

    async mkdir(path: string): Promise<Result<void, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        if (normalized === "/") {
            return Result.err(new AppError("VFS_INVALID_PATH", {path, reason: "cannot mkdir root", detail: `Invalid path ${path}: cannot mkdir root`}));
        }
        const nameCheck = EntryNameValidator.assertValid(normalized);
        if (!nameCheck.ok) return nameCheck;

        const existing = await this.repo.findByPath(normalized);
        if (!existing.ok) return Result.err(existing.error);
        if (existing.value != null) {
            return Result.err(new AppError("VFS_ALREADY_EXISTS", {path: normalized, detail: `Path already exists: ${normalized}`}));
        }

        const parent = Path.dirname(normalized);
        if (!parent.ok) return Result.err(parent.error);
        // 根 `/` 自身无前置目录行校验（根行由种子段 / 迁移体补种）
        if (parent.value !== "/") {
            const parentEntry = await this.repo.findByPath(parent.value);
            if (!parentEntry.ok) return Result.err(parentEntry.error);
            if (parentEntry.value == null) {
                return Result.err(new AppError("VFS_PARENT_NOT_FOUND", {path: parent.value, detail: `Parent not found: ${parent.value}`}));
            }
            if (parentEntry.value.entryKind !== "directory") {
                return Result.err(new AppError("VFS_NOT_A_DIRECTORY", {path: parent.value, detail: `Not a directory: ${parent.value}`}));
            }
        }

        const inserted = await this.repo.insertDirectory(normalized);
        if (!inserted.ok) return inserted;
        return Result.ok(undefined);
    }

    async read(path: string): Promise<Result<VfsReadResult, AppError>> {
        const entry = await this.repo.findByPath(path);
        if (!entry.ok) return Result.err(entry.error);
        if (entry.value == null) {
            return Result.err(new AppError("VFS_NOT_FOUND", {path, detail: `Path not found: ${path}`}));
        }
        if (entry.value.entryKind === "directory") {
            return Result.err(new AppError("VFS_IS_DIRECTORY", {path, detail: `Path is a directory: ${path}`}));
        }
        return Result.ok({
            path: entry.value.path,
            content: entry.value.content,
            version: entry.value.version,
            mtimeMs: entry.value.mtimeMs,
        });
    }

    async findContentSize(path: string): Promise<Result<VfsContentSize | null, AppError>> {
        return this.repo.findContentSizeByPath(path);
    }

    async write(path: string, content: string): Promise<Result<{ version: number }, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        const existing = await this.repo.findByPath(normalized);
        if (!existing.ok) return Result.err(existing.error);
        if (existing.value?.entryKind === "directory") {
            return Result.err(new AppError("VFS_IS_DIRECTORY", {path: normalized, detail: `Path is a directory: ${normalized}`}));
        }
        if (existing.value == null) {
            // 只拦「创建」：存量条目（含 zip 导入的历史名）内容更新不重新审判名字
            const nameCheck = EntryNameValidator.assertValid(normalized);
            if (!nameCheck.ok) return Result.err(nameCheck.error);
            const parentCheck = await ParentDirs.ensure(this.repo, normalized);
            if (!parentCheck.ok) return Result.err(parentCheck.error);
            return this.repo.insert(normalized, content);
        }
        return this.repo.update(normalized, content, existing.value.version + 1);
    }

    async replace(path: string, oldString: string, newString: string, options?: { replaceAll?: boolean }): Promise<Result<{ version: number; replacements: number }, AppError>> {
        const current = await this.read(path);
        if (!current.ok) return Result.err(current.error);
        const computed = ReplaceResult.compute(path, current.value.content, oldString, newString, { replaceAll: options?.replaceAll });
        if (!computed.ok) return Result.err(computed.error);
        const { nextContent, replacements } = computed.value;

        const result = await this.repo.update(path, nextContent, current.value.version + 1);
        if (!result.ok) return Result.err(result.error);
        return Result.ok({ version: result.value.version, replacements });
    }

    async glob(pattern: string, options?: { cwd?: string }): Promise<Result<string[], AppError>> {
        // glob 内核：repo 全量路径 → cwd 子树过滤 → 模式匹配 → 排序（Result 包装在本方法收口）。
        const paths = await this.repo.listAllPaths();
        const cwd = options?.cwd;
        const matched = paths.filter((entryPath) => {
            if (cwd != null && cwd !== "/" && entryPath !== cwd && !entryPath.startsWith(`${cwd}/`)) {
                return false;
            }
            return GlobMatch.match(pattern, entryPath);
        });
        matched.sort();
        return Result.ok(matched);
    }

    async grep(pattern: string, options?: VfsGrepOptions): Promise<Result<VfsGrepMatch[], AppError>> {
        const rows = await this.repo.scanContents(options?.pathPrefix);
        if (!rows.ok) return Result.err(rows.error);
        const filtered = options?.pathGlob != null ? rows.value.filter((row) => GlobMatch.match(options.pathGlob!, row.path)) : rows.value;
        const matches = VfsGrep.grepContents(filtered, pattern, options);
        if (!matches.ok) return matches;
        return Result.ok(matches.value);
    }

    async delete(path: string, options?: { recursive?: boolean }): Promise<Result<void, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        if (normalized === "/") {
            return Result.err(new AppError("VFS_INVALID_PATH", {path, reason: "cannot delete root", detail: `Invalid path ${path}: cannot delete root`}));
        }
        // repo.delete 的已知域失败（VFS_NOT_FOUND / VFS_DIRECTORY_NOT_EMPTY）沿
        // Result 接力——端口契约「命中 0 行返回 Err」由本层透传给调用方。
        const deleted = await this.repo.delete(normalized, {
            recursive: options?.recursive === true,
        });
        if (!deleted.ok) return Result.err(deleted.error);
        return Result.ok(undefined);
    }

    async resetHeadToVersion(path: string, _version: number): Promise<Result<void, AppError>> {
        // 无 revision 层：补偿合同依赖 revision，禁止静默 no-op
        return Result.err(new AppError("VFS_OPERATION_UNSUPPORTED", { detail: `resetHeadToVersion is unsupported without revision history: ${path}` }));
    }

    /** nm-style: keep-public — VfsService 端口方法；无 revision 层时与物理 delete 等价。 */
    hardDelete(path: string, options?: { recursive?: boolean }): Promise<Result<void, AppError>> {
        // 无墓碑可 append 时与物理 delete 一致
        return this.delete(path, options);
    }

    async renamePath(from: string, _to: string, _options?: { overwrite?: boolean }): Promise<Result<void, AppError>> {
        // rename 原语依赖事务 + repo，本服务只拿 repo 不在事务里跑；
        // 生产 wiring 走 RevisionAwareVfsService，不会命中此分支。
        return Result.err(new AppError("VFS_OPERATION_UNSUPPORTED", { detail: `renamePath is unsupported without revision history: ${from}` }));
    }

    async renamePrefix(oldDir: string, _newDir: string): Promise<Result<void, AppError>> {
        return Result.err(new AppError("VFS_OPERATION_UNSUPPORTED", { detail: `renamePrefix is unsupported without revision history: ${oldDir}` }));
    }
}
