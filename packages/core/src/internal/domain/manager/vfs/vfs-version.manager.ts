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
import { Result } from "@/api/common/errors/result.js";
import { Path } from "@/api/common/util/path.js";
import { assert } from "@/api/common/util/assert.js";
import { VfsRuleCodec } from "@/internal/domain/component/vfs/vfs-rule-codec.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { VfsEntryKind, VfsStat, VfsVersionMeta } from "@/api/model/vfs/vfs-entry-meta.js";
import type { VfsReadResult } from "@/api/model/vfs/vfs-reading.js";
import type { VfsRevisionSource } from "@/internal/domain/model/vfs/vfs-revision.js";
import type { VfsHeadUpdate } from "@/internal/domain/repository/vfs/port/vfs-entry.port.js";
import type { VfsRevisionInsertInput } from "@/internal/domain/repository/vfs/port/vfs-revision.port.js";

export class VfsVersionManager extends BaseManager {
    protected readonly row = "vfsVersionManager";
    static readonly row = "vfsVersionManager" as const;

    private get entryRepository() { return this.container.get("vfsEntryRepository"); }

    private get revisionRepository() { return this.container.get("vfsRevisionRepository"); }

    private get contentStore() { return this.container.get("vfsContentRepository"); }

    private async loadContent(hash: string | null): Promise<Result<string, AppError>> {
        if (hash != null && hash.length > 0) {
            const loaded = await this.contentStore.queryByHashes([hash]);
            if (!loaded.ok) {
                return Result.err(loaded.error);
            }
            const content = loaded.value.get(hash);
            if (content != null) {
                return Result.ok(content);
            }
            return Result.err(new AppError("VFS_CONTENT_BLOB_MISSING", { contentHash: hash, detail: `文件正文不存在: ${hash}` }));
        }
        return Result.err(new AppError("VFS_CONTENT_BLOB_MISSING", { detail: "文件没有正文" }));
    }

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
            if (normalized.length > 0) {
                if (status === "deleted") {
                    const maxVersion = await versions.revisionRepository.queryMaxVersion();
                    if (!maxVersion.ok) {
                        return Result.err(maxVersion.error);
                    }
                    let version = maxVersion.value + 1;
                    const mtimeMs = Date.now();
                    const rows: VfsRevisionInsertInput[] = [];
                    const versionsOut: number[] = [];
                    for (const path of normalized) {
                        rows.push({ version, path, contentHash: null, status: "deleted", mtimeMs, source });
                        versionsOut.push(version);
                        version += 1;
                    }
                    const appended = await versions.revisionRepository.insert(rows);
                    if (!appended.ok) {
                        return Result.err(appended.error);
                    }
                    return Result.ok(versionsOut);
                }
                const headers = await versions.entryRepository.queryByPaths(normalized);
                if (!headers.ok) {
                    return Result.err(headers.error);
                }
                const latestByPath = await versions.revisionRepository.queryLatestByPaths(normalized);
                if (!latestByPath.ok) {
                    return Result.err(latestByPath.error);
                }
                const versionsOut: number[] = new Array(normalized.length);
                const headUpdates: VfsHeadUpdate[] = [];
                const pending: Array<{ readonly index: number; readonly path: string; readonly contentHash: string; readonly mtimeMs: number }> = [];
                for (let index = 0; index < normalized.length; index += 1) {
                    const path = normalized[index]!;
                    const entry = headers.value.get(path);
                    if (entry == null) {
                        return Result.err(new AppError("VFS_NOT_FOUND", { path, detail: `Path not found: ${path}` }));
                    }
                    if (entry.entryKind === "directory") {
                        return Result.err(new AppError("VFS_IS_DIRECTORY", { path, detail: `Path is a directory: ${path}` }));
                    }
                    assert(entry.contentHash != null, `[invariant] live file head without content hash: ${path}`);
                    const latest = latestByPath.value.get(path);
                    if (latest?.status === "active" && latest.contentHash === entry.contentHash) {
                        versionsOut[index] = latest.version;
                        if (entry.version !== latest.version) {
                            headUpdates.push({ path, version: latest.version, contentHash: entry.contentHash, mtimeMs: entry.mtimeMs });
                        }
                        continue;
                    }
                    pending.push({ index, path, contentHash: entry.contentHash, mtimeMs: entry.mtimeMs });
                }
                if (pending.length > 0) {
                    const maxVersion = await versions.revisionRepository.queryMaxVersion();
                    if (!maxVersion.ok) {
                        return Result.err(maxVersion.error);
                    }
                    let version = maxVersion.value + 1;
                    const rows: VfsRevisionInsertInput[] = [];
                    for (const item of pending) {
                        rows.push({ version, path: item.path, contentHash: item.contentHash, status: "active", mtimeMs: item.mtimeMs, source });
                        headUpdates.push({ path: item.path, version, contentHash: item.contentHash, mtimeMs: item.mtimeMs });
                        versionsOut[item.index] = version;
                        version += 1;
                    }
                    const appended = await versions.revisionRepository.insert(rows);
                    if (!appended.ok) {
                        return Result.err(appended.error);
                    }
                }
                if (headUpdates.length > 0) {
                    const pointed = await versions.entryRepository.updateByPaths(headUpdates);
                    if (!pointed.ok) {
                        return Result.err(pointed.error);
                    }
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
        const found = await this.entryRepository.queryByPath(normalized);
        if (!found.ok) {
            return Result.err(found.error);
        }
        const entry = found.value;
        const history = await this.revisionRepository.queryByParams({ path: normalized });
        if (!history.ok) {
            return Result.err(history.error);
        }
        const rows = history.value;
        const versions: VfsVersionMeta[] = rows.map((row) => ({ version: row.version, mtimeMs: row.mtimeMs, source: row.source, deleted: row.status === "deleted", contentHash: row.contentHash }));
        if (version != null) {
            const selected = versions.find((meta) => meta.version === version);
            if (selected != null) {
                const revision = await this.revisionRepository.queryByParams({ path: normalized, version });
                if (!revision.ok) {
                    return Result.err(revision.error);
                }
                const kind: VfsEntryKind = entry?.entryKind === "directory" ? "directory" : "file";
                const rule = entry == null ? Result.ok(VfsRuleCodec.defaultRule(kind)) : VfsRuleCodec.parse(entry.entryKind, entry.ruleJson);
                if (!rule.ok) {
                    return Result.err(rule.error);
                }
                let size: number | null = null;
                const revisionRow = revision.value[0] ?? null;
                if (revisionRow?.status === "active") {
                    const content = await this.loadContent(revisionRow.contentHash);
                    if (!content.ok) {
                        return Result.err(content.error);
                    }
                    size = kind === "directory" ? null : content.value.length;
                }
                return Result.ok({ path: normalized, kind, size, current: selected, versions, rule: rule.value, live: entry != null });
            }
            return Result.err(new AppError("VFS_NOT_FOUND", { path: normalized, detail: `revision not found: ${normalized}@${version}` }));
        }
        if (entry == null) {
            const latest = versions[versions.length - 1];
            if (latest != null) {
                const latestRevision = await this.revisionRepository.queryByParams({ path: normalized, version: latest.version });
                if (!latestRevision.ok) {
                    return Result.err(latestRevision.error);
                }
                let size: number | null = null;
                const latestRow = latestRevision.value[0] ?? null;
                if (latestRow?.status === "active") {
                    const content = await this.loadContent(latestRow.contentHash);
                    if (!content.ok) {
                        return Result.err(content.error);
                    }
                    size = content.value.length;
                }
                return Result.ok({ path: normalized, kind: "file", size, current: latest, versions, rule: VfsRuleCodec.defaultRule("file"), live: false });
            }
            return Result.err(new AppError("VFS_NOT_FOUND", { path: normalized, detail: `Path not found: ${normalized}` }));
        }
        const rule = VfsRuleCodec.parse(entry.entryKind, entry.ruleJson);
        if (!rule.ok) {
            return Result.err(rule.error);
        }
        const placeholder = (versionNumber: number): VfsVersionMeta => ({ version: versionNumber, mtimeMs: entry.mtimeMs, source: "user", deleted: false, contentHash: null });
        if (entry.entryKind !== "directory") {
            const current = versions.find((meta) => meta.version === entry.version) ?? placeholder(versions.length === 0 ? 0 : entry.version);
            const content = await this.loadContent(entry.contentHash);
            if (!content.ok) {
                return Result.err(content.error);
            }
            return Result.ok({ path: normalized, kind: "file", size: content.value.length, current, versions, rule: rule.value, live: true });
        }
        return Result.ok({ path: normalized, kind: "directory", size: null, current: versions.find((meta) => meta.version === entry.version) ?? placeholder(0), versions, rule: rule.value, live: true });
    }

    /** 读某一版的正文；版本不存在或是删除记录报 VFS_NOT_FOUND。 */
    // nm-style: keep-public — 五方法版本读口之一，工具与对外能力保留。
    async readVersion(path: string, version: number): Promise<Result<VfsReadResult, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) {
            return Result.err(resolved.error);
        }
        const revision = await this.revisionRepository.queryByParams({ path: resolved.value, version });
        if (!revision.ok) {
            return Result.err(revision.error);
        }
        const target = revision.value[0] ?? null;
        if (target != null && target.status === "active") {
            const content = await this.loadContent(target.contentHash);
            if (!content.ok) {
                return Result.err(content.error);
            }
            return Result.ok({ path: resolved.value, content: content.value, version: target.version, mtimeMs: target.mtimeMs });
        }
        return Result.err(new AppError("VFS_NOT_FOUND", { path: resolved.value, detail: `revision content unavailable: ${resolved.value}@${version}` }));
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
                const target = await versions.revisionRepository.queryByParams({ path, version: item.version });
                if (!target.ok) {
                    return Result.err(target.error);
                }
                const targetRow = target.value[0] ?? null;
                if (targetRow == null || targetRow.status !== "active") {
                    return Result.err(new AppError("VFS_NOT_FOUND", { path, detail: `revision not found for reset: ${path}@${item.version}` }));
                }
                assert(targetRow.contentHash != null, `[invariant] active revision without content hash: ${path}@${item.version}`);
                const pointed = await versions.entryRepository.updateByPath(path, { headVersion: item.version, contentHash: targetRow.contentHash, mtimeMs: targetRow.mtimeMs, fileOnly: true, insertIfMissing: true });
                if (!pointed.ok) {
                    return Result.err(pointed.error);
                }
                const deletedAfter = await versions.revisionRepository.deleteByParams({ path, afterVersion: item.version });
                if (!deletedAfter.ok) {
                    return Result.err(deletedAfter.error);
                }
            }
            for (const raw of removedPaths) {
                const resolved = Path.normalize(raw);
                if (!resolved.ok) {
                    return Result.err(resolved.error);
                }
                const path = resolved.value;
                const entry = await versions.entryRepository.queryByPath(path);
                if (!entry.ok) {
                    return Result.err(entry.error);
                }
                if (entry.value?.entryKind === "directory") {
                    const deleted = await versions.entryRepository.deleteByParams({ pathPrefix: path });
                    if (!deleted.ok) {
                        return Result.err(deleted.error);
                    }
                    const deletedUnder = await versions.revisionRepository.deleteByParams({ rootPath: path, rangeEnd: Path.subtreeRangeEnd(path) });
                    if (!deletedUnder.ok) {
                        return Result.err(deletedUnder.error);
                    }
                    continue;
                }
                if (entry.value != null) {
                    const children = await versions.entryRepository.queryByParent(path);
                    if (!children.ok) {
                        return Result.err(children.error);
                    }
                    if (children.value.length > 0) {
                        return Result.err(new AppError("VFS_DIRECTORY_NOT_EMPTY", { path, detail: `Directory not empty: ${path}` }));
                    }
                    const deleted = await versions.entryRepository.deleteByParams({ paths: [path] });
                    if (!deleted.ok) {
                        return Result.err(deleted.error);
                    }
                }
                const deletedAfter = await versions.revisionRepository.deleteByParams({ path, afterVersion: 0 });
                if (!deletedAfter.ok) {
                    return Result.err(deletedAfter.error);
                }
            }
            return Result.ok(undefined);
        });
    }
}
