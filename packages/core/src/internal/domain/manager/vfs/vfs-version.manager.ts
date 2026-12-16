/**
 * 版本管理器：版本的记录、查询、还原、强制回退。
 *
 * 版本是检查点快照：只有用户保存、检查点捕获（record valid）与删除文件（record deleted）
 * 会追加版本行。`reset` 是回滚专用的强制回退：把条目指针拨回目标版本并真删之后的版本行，
 * 清单外的路径连条目一起删掉、版本行全部真删。
 *
 * @module domain/manager/vfs/vfs-version.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { Path } from "@/api/common/path.js";
import { assert } from "@/api/common/assert.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { VfsEntryKind, VfsStat, VfsVersionMeta } from "@/api/model/vfs/vfs-entry-meta.js";
import type { VfsReadResult } from "@/api/model/vfs/vfs-reading.js";
import type { VfsRevisionSource } from "@/internal/domain/model/vfs/vfs-revision.js";

export class VfsVersionManager extends BaseManager {
    protected readonly row = "vfsVersionManager";
    static readonly row = "vfsVersionManager" as const;

    private get entryRepository() { return this.container.get("vfsEntryRepository"); }

    private get revisionRepository() { return this.container.get("vfsRevisionRepository"); }

    /**
     * 追加版本行：一次取号按序分配，返回与 paths 同序的版本号。
     * `valid` 记当前条目内容（内容哈希与最新一条有效版本相同的沿用那一版并拨回指针）；
     * `deleted` 记删除记录（不依赖条目还在）。
     */
    // nm-style: keep-public — 版本记录唯一入口，用户保存 / 检查点捕获 / 删除经登记行调用。
    async record(paths: readonly string[], source: VfsRevisionSource, status: "valid" | "deleted"): Promise<Result<number[], AppError>> {
        return this.transactional(async (versions) => {
            const normalized: string[] = [];
            for (const raw of paths) {
                const resolved = Path.normalize(raw);
                if (!resolved.ok) {
                    return Result.err(resolved.error);
                }
                normalized.push(resolved.value);
            }
            if (normalized.length !== 0) {
                if (status === "deleted") {
                    const versionsOut: number[] = [];
                    let version = (await versions.revisionRepository.selectMaxVersion()) + 1;
                    const mtimeMs = Date.now();
                    for (const path of normalized) {
                        await versions.revisionRepository.append({ version, path, contentHash: null, status: "deleted", mtimeMs, source });
                        versionsOut.push(version);
                        version += 1;
                    }
                    return Result.ok(versionsOut);
                }
                const versionsOut: number[] = new Array(normalized.length);
                const pending: Array<{ readonly index: number; readonly path: string; readonly contentHash: string; readonly mtimeMs: number }> = [];
                for (let index = 0; index < normalized.length; index += 1) {
                    const path = normalized[index]!;
                    const entry = await versions.entryRepository.findEntryHeader(path);
                    if (!entry.ok) {
                        return Result.err(entry.error);
                    }
                    if (entry.value == null) {
                        return Result.err(new AppError("VFS_NOT_FOUND", { path, detail: `Path not found: ${path}` }));
                    }
                    if (entry.value.kind === "directory") {
                        return Result.err(new AppError("VFS_IS_DIRECTORY", { path, detail: `Path is a directory: ${path}` }));
                    }
                    assert(entry.value.contentHash != null, `[invariant] live file head without content hash: ${path}`);
                    const rows = await versions.revisionRepository.listByPath(path);
                    const latest = rows[rows.length - 1];
                    if (latest?.status === "active" && latest.contentHash === entry.value.contentHash) {
                        versionsOut[index] = latest.version;
                        if (entry.value.version !== latest.version) {
                            const pointed = await versions.entryRepository.setHeadContentHash(path, { version: latest.version, contentHash: entry.value.contentHash, mtimeMs: entry.value.mtimeMs });
                            if (!pointed.ok) {
                                return Result.err(pointed.error);
                            }
                        }
                        continue;
                    }
                    pending.push({ index, path, contentHash: entry.value.contentHash, mtimeMs: entry.value.mtimeMs });
                }
                let version = (await versions.revisionRepository.selectMaxVersion()) + 1;
                for (const item of pending) {
                    await versions.revisionRepository.append({ version, path: item.path, contentHash: item.contentHash, status: "active", mtimeMs: item.mtimeMs, source });
                    const pointed = await versions.entryRepository.setHeadContentHash(item.path, { version, contentHash: item.contentHash, mtimeMs: item.mtimeMs });
                    if (!pointed.ok) {
                        return Result.err(pointed.error);
                    }
                    versionsOut[item.index] = version;
                    version += 1;
                }
                return Result.ok(versionsOut);
            }
            return Result.ok([]);
        });
    }

    /**
     * 路径的元信息：不带 `version` 是条目行当前指向的那一版，带了是指定的一版；
     * `versions` 是这个路径现存的全部版本（有效与删除记录都列）。条目还没有任何版本时
     * 列表为空、`current` 给版本号 0 的占位。
     */
    // nm-style: keep-public — 版本读口，file_history 服务与 workplace 缓存探测经登记行调用。
    async stat(path: string, version?: number): Promise<Result<VfsStat, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) {
            return Result.err(resolved.error);
        }
        const normalized = resolved.value;
        const found = await this.entryRepository.findByPath(normalized);
        if (!found.ok) {
            return Result.err(found.error);
        }
        const entry = found.value;
        const rows = await this.revisionRepository.listByPath(normalized);
        const versions: VfsVersionMeta[] = rows.map((row) => ({ version: row.version, mtimeMs: row.mtimeMs, source: row.source, deleted: row.status === "deleted", contentHash: row.contentHash }));
        if (version != null) {
            const selected = versions.find((meta) => meta.version === version);
            if (selected != null) {
                const content = await this.revisionRepository.findByPathAndVersion(normalized, version);
                if (!content.ok) {
                    return Result.err(content.error);
                }
                const kind: VfsEntryKind = entry?.entryKind === "directory" ? "directory" : "file";
                const size = kind === "directory" || content.value?.content == null ? null : content.value.content.length;
                return Result.ok({ path: normalized, kind, size, current: selected, versions, ruleJson: entry?.ruleJson ?? null, live: entry != null });
            }
            return Result.err(new AppError("VFS_NOT_FOUND", { path: normalized, detail: `revision not found: ${normalized}@${version}` }));
        }
        if (entry == null) {
            const latest = versions[versions.length - 1];
            if (latest != null) {
                const latestContent = await this.revisionRepository.findByPathAndVersion(normalized, latest.version);
                if (!latestContent.ok) {
                    return Result.err(latestContent.error);
                }
                const size = latestContent.value?.content == null ? null : latestContent.value.content.length;
                return Result.ok({ path: normalized, kind: "file", size, current: latest, versions, ruleJson: null, live: false });
            }
            return Result.err(new AppError("VFS_NOT_FOUND", { path: normalized, detail: `Path not found: ${normalized}` }));
        }
        const placeholder = (versionNumber: number): VfsVersionMeta => ({ version: versionNumber, mtimeMs: entry.mtimeMs, source: "user", deleted: false, contentHash: null });
        if (entry.entryKind !== "directory") {
            const current = versions.find((meta) => meta.version === entry.version) ?? placeholder(versions.length === 0 ? 0 : entry.version);
            return Result.ok({ path: normalized, kind: "file", size: entry.content.length, current, versions, ruleJson: entry.ruleJson, live: true });
        }
        return Result.ok({ path: normalized, kind: "directory", size: null, current: versions.find((meta) => meta.version === entry.version) ?? placeholder(0), versions, ruleJson: entry.ruleJson, live: true });
    }

    /** 读某一版的正文；版本不存在或是删除记录报 VFS_NOT_FOUND。 */
    // nm-style: keep-public — 五方法版本读口之一，工具与对外能力保留。
    async readVersion(path: string, version: number): Promise<Result<VfsReadResult, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) {
            return Result.err(resolved.error);
        }
        const revision = await this.revisionRepository.findByPathAndVersion(resolved.value, version);
        if (!revision.ok) {
            return Result.err(revision.error);
        }
        if (revision.value == null || revision.value.content == null) {
            return Result.err(new AppError("VFS_NOT_FOUND", { path: resolved.value, detail: `revision content unavailable: ${resolved.value}@${version}` }));
        }
        return Result.ok({ path: resolved.value, content: revision.value.content, version: revision.value.version, mtimeMs: revision.value.mtimeMs });
    }

    /**
     * 还原到某一版：把那一版的内容写成当前内容，并像用户保存那样记一版 user / valid。
     * 选的是删除记录时，取它之前最近一个有效版本的内容（用于恢复已删的文件）。
     */
    // nm-style: keep-public — 对外的还原入口，file_history 服务经登记行调用。
    async revert(path: string, version: number): Promise<Result<{ version: number }, AppError>> {
        return this.transactional(async (versions) => {
            const resolved = Path.normalize(path);
            if (!resolved.ok) {
                return Result.err(resolved.error);
            }
            const normalized = resolved.value;
            const selected = await versions.revisionRepository.findByPathAndVersion(normalized, version);
            if (!selected.ok) {
                return Result.err(selected.error);
            }
            if (selected.value == null) {
                return Result.err(new AppError("VFS_NOT_FOUND", { path: normalized, detail: `file history version not found: ${normalized}@${version}` }));
            }
            let content = selected.value.content;
            if (selected.value.status === "deleted") {
                const rows = await versions.revisionRepository.listByPath(normalized);
                const previous = rows.filter((row) => row.version < version && row.status === "active").at(-1);
                if (previous == null) {
                    return Result.err(new AppError("VFS_NOT_FOUND", { path: normalized, detail: `no active revision before tombstone to restore: ${normalized}@${version}` }));
                }
                const previousContent = await versions.revisionRepository.findByPathAndVersion(normalized, previous.version);
                if (!previousContent.ok) {
                    return Result.err(previousContent.error);
                }
                content = previousContent.value?.content ?? null;
            }
            if (content != null) {
                const written = await versions.container.get("vfsManager").write(normalized, content);
                if (!written.ok) {
                    return Result.err(written.error);
                }
                const recorded = await versions.record([normalized], "user", "valid");
                if (!recorded.ok) {
                    return Result.err(recorded.error);
                }
                return Result.ok({ version: recorded.value[0]! });
            }
            return Result.err(new AppError("VFS_NOT_FOUND", { path: normalized, detail: `revision content unavailable: ${normalized}@${version}` }));
        });
    }

    /**
     * 回滚强制回退：检查点清单里的文件把条目指针拨回目标版本并真删之后的版本行；
     * 清单外的路径（文件或目录）删掉条目行并真删版本行。
     */
    // nm-style: keep-public — 回滚链强制回退入口，rollback-flow / 恢复补偿经登记行调用。
    async reset(entries: ReadonlyArray<{ readonly path: string; readonly version: number }>, removedPaths: readonly string[]): Promise<Result<void, AppError>> {
        return this.transactional(async (versions) => {
            for (const item of entries) {
                const resolved = Path.normalize(item.path);
                if (!resolved.ok) {
                    return Result.err(resolved.error);
                }
                const path = resolved.value;
                const target = await versions.revisionRepository.findByPathAndVersion(path, item.version);
                if (!target.ok) {
                    return Result.err(target.error);
                }
                if (target.value == null || target.value.status !== "active") {
                    return Result.err(new AppError("VFS_NOT_FOUND", { path, detail: `revision not found for reset: ${path}@${item.version}` }));
                }
                assert(target.value.contentHash != null, `[invariant] active revision without content hash: ${path}@${item.version}`);
                const pointed = await versions.entryRepository.setHeadContentHash(path, { version: item.version, contentHash: target.value.contentHash, mtimeMs: target.value.mtimeMs });
                if (!pointed.ok) {
                    return Result.err(pointed.error);
                }
                await versions.revisionRepository.deleteVersionsAfter(path, item.version);
            }
            for (const raw of removedPaths) {
                const resolved = Path.normalize(raw);
                if (!resolved.ok) {
                    return Result.err(resolved.error);
                }
                const path = resolved.value;
                const entry = await versions.entryRepository.findEntryHeader(path);
                if (!entry.ok) {
                    return Result.err(entry.error);
                }
                if (entry.value?.kind === "directory") {
                    const deleted = await versions.entryRepository.deleteRecursiveIfAny(path);
                    if (!deleted.ok) {
                        return Result.err(deleted.error);
                    }
                    await versions.revisionRepository.deleteUnderPrefix(path, Path.subtreeRangeEnd(path));
                    continue;
                }
                if (entry.value != null) {
                    const deleted = await versions.entryRepository.delete(path, { recursive: false });
                    if (!deleted.ok && deleted.error.key !== "VFS_NOT_FOUND") {
                        return Result.err(deleted.error);
                    }
                }
                await versions.revisionRepository.deleteVersionsAfter(path, 0);
            }
            return Result.ok(undefined);
        });
    }
}
