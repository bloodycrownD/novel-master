/**
 * Deep-copies vfs_entry rows under a path-prefix pair.
 *
 * 统一路径模型：入参为 `(fromPathPrefix) → (toPathPrefix)` 的同树前缀端点，
 * path 列即对外绝对路径。拷贝只写 entry 行（新建行 head_version 传占位 1），
 * 版本行由链尾单一执行点播种：replaceSubtree 链走 LiveHeadRevisionSeeder，
 * fork/copy 走 ForkCopySeeder.prepareTarget（变更点 14/19）。
 *
 * @module domain/manager/vfs/vfs-tree-copy
 */

import type { LongTaskHooks } from "@/api/model/abort/abort-scope.js";
import { Result } from "@/api/common/errors/either.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Interrupt, Outcome } from "@/api/common/errors/outcome.js";
import type { VfsContentStore } from "../../repo/vfs/port/vfs-content-store.port.js";
import type { VfsEntryRepository } from "../../repo/vfs/port/vfs-entry.port.js";
import type { VfsRevisionRepository } from "../../repo/vfs/port/vfs-revision.port.js";
import { Path } from "@/api/common/path.js";
import { LiveHeadRevisionSeeder } from "./seed-live-head-revisions.manager.js";
import { VfsExcludePrefixes } from "../../component/vfs/vfs-exclude-prefixes.js";

/** 拷贝/替换的端点：路径前缀（源侧扫描、目标侧变更各持一份）。 */
export interface VfsCopyEndpoint {
    readonly pathPrefix: string;
}

/**
 * 树拷贝/替换的统一参数对象（>4 参签名收口）：依赖与语义参数同对象，
 * 字段名即文档；`contentStore` 仅在共享 blob 写入路径使用，缺省跳过快慢路径判定。
 */
export type VfsTreeCopyParams = {
    readonly repo: VfsEntryRepository;
    readonly from: VfsCopyEndpoint;
    readonly to: VfsCopyEndpoint;
    mapPath?: (relative: string) => string;

    /**
   * 隔离豁免：拷贝源时跳过这些逻辑路径前缀（如 `meta/skills`），
   * 默认空数组 = 现行为完全不变。前缀可带或不带前导 `/`。
   */
    readonly excludePrefixes?: string[];

    /**
   * 可选 revision repo：replaceSubtree 传入时，拷贝后由
   * LiveHeadRevisionSeeder 为目标树播种全局号版本行并重指向 head
   * （fork/copy 的播种主体是 ForkCopySeeder.prepareTarget，直调 copyTree
   * 不要传以免双重播种）。
   */
    readonly revisions?: VfsRevisionRepository;

    /** content store：共享 blob 写入前执行 ensureBlob / findExistingBlobHashes。 */
    readonly contentStore?: VfsContentStore;

    /**
   * 长任务注入钩子（可选）：每个文件边界 `checkpoint()` 同步判停，命中即
   * 返回 `Outcome.cancelled` / `Outcome.replaced`，已复制的文件保持完整
   * （单文件 / 单批次原子）；每累计 20 个文件调一次 `onProgress` 让路。
   *
   * 调用方注入形态：`{ checkpoint: () => scope.checkpoint(), onProgress: () => { void scope.yieldToUi(); } }`
   * （`yieldToUi()` 返回 `Promise<Interrupt | null>`，不能直接赋给 `() => void`）。
   */
    readonly hooks?: LongTaskHooks;
};

/**
 * 文件边界：先同步判停，通过后按累计文件数每 20 个让路一次。
 *
 * `hooks?.checkpoint?.()` 未注入时得到 `undefined`，判空必须用宽松的
 * `hit != null`——写成 `hit !== null` 会把 undefined 误判为命中，随后取
 * `.reason` 直接崩。累计文件数 / 让路阈值是跨文件边界的节流游标，
 * 由 progress 槽对象承载（调用方持同一引用，跨调用累计）。
 */
const checkpointFiles = async (progress: { files: number; nextYieldAt: number }, hooks: LongTaskHooks | undefined, fileCount = 1): Promise<Interrupt | null> => {
    const hit = hooks?.checkpoint?.();
    if (hit != null) return hit;
    progress.files += fileCount;
    if (progress.files >= progress.nextYieldAt) {
        progress.nextYieldAt = progress.files + 20;
        await hooks?.onProgress?.();
    }
    return null;
};

export const VfsTreeCopy = {
    /**
   * 用 scanContents 解出前缀下所有文件的明文，返回 path→content 映射。
   *
   * @remarks 仅在回退路径（blob 缺失或无 hash）调用；快路径不触发。
   */
    async resolvePlainContentMap(repo: VfsEntryRepository, pathPrefix: string): Promise<Result<Map<string, string>, AppError>> {
        const rows = await repo.scanContents(pathPrefix);
        if (!rows.ok) return Result.err(rows.error);
        const map = new Map<string, string>();
        for (const row of rows.value) {
            map.set(row.path, row.content);
        }
        return Result.ok(map);
    },

    /** 供三侧（拷贝/删除/seed）统一取排除前缀，缺省为空数组。 */
    resolveExcludePrefixes(excludePrefixes: readonly string[] | undefined): readonly string[] {
        return excludePrefixes ?? [];
    },

    /**
   * Copies all vfs entries under `fromPathPrefix` to `toPathPrefix`。
   *
   * 文件行优先复制 `content_hash`（共享 blob）；无 hash 时再 put 同源明文一次。
   * 只写 entry 行（新建行 head_version 传占位 1），版本行由链尾播种点统一落
   * （见模块头注释）；全局发号下不存在「续号」问题，head 的最终形态由播种点
   * 重指向决定。
   *
   * 长任务注入（`options.hooks`）：每个文件边界 `checkpoint()` 同步判停，命中即
   * 返回 `Outcome.cancelled` / `Outcome.replaced`（中断不是错误），已复制的文件
   * 保持完整（单文件 / 单批次原子）；每累计 20 个文件让路一次。
   */
    async copyTree(p: VfsTreeCopyParams): Promise<Outcome<void>> {
        const { repo, from, to } = p;
        const excludePrefixes = VfsTreeCopy.resolveExcludePrefixes(p.excludePrefixes);
        const hooks = p.hooks;
        const contentStore = p.contentStore;
        const mapPath = p.mapPath;
        // 累计文件数 / 下次让路阈值（每 20 个文件让路一次的节流游标）。
        const progress = { files: 0, nextYieldAt: 20 };

        // --- 目录：批量检查存在 + 批量 INSERT ---
        const dirPaths = await repo.listDirectoryPathsUnderPrefix(from.pathPrefix);
        const targetDirPaths: string[] = [];
        for (const dirPath of dirPaths) {
            if (VfsExcludePrefixes.isPathExcluded(dirPath, excludePrefixes)) {
                continue;
            }
            // 排除前缀的祖先目录不镜像到目标，避免残留空目录链（如只排除 meta/skills
            // 时，源里单独为它存在的 /meta 不该出现在目标）。
            if (excludePrefixes.length > 0 && VfsExcludePrefixes.isPathAncestorOfExcluded(dirPath, excludePrefixes)) {
                continue;
            }
            const relative = Path.relative(from.pathPrefix, dirPath);
            if (!relative.ok) return { kind: "failed", error: relative.error };
            if (relative.value.length === 0) {
                continue;
            }
            const mapped = mapPath ? mapPath(relative.value) : relative.value;
            const targetDirJoin = Path.join(to.pathPrefix, mapped);
            if (!targetDirJoin.ok) return { kind: "failed", error: targetDirJoin.error };
            targetDirPaths.push(targetDirJoin.value);
        }
        if (targetDirPaths.length > 0) {
            const existingDirs = await repo.findExistingPaths(targetDirPaths);
            if (!existingDirs.ok) return { kind: "failed", error: existingDirs.error };
            const newDirs = targetDirPaths.filter((path) => !existingDirs.value.has(path));
            if (newDirs.length > 0) {
                const inserted = await repo.batchInsertDirectoryEntries(newDirs);
                if (!inserted.ok) return { kind: "failed", error: inserted.error };
            }
        }

        // --- 文件：scanFileEntriesWithMeta 一次 SELECT 拿全部元数据（不解明文）---
        const scannedFiles = await repo.scanFileEntriesWithMeta(from.pathPrefix);
        if (!scannedFiles.ok) return { kind: "failed", error: scannedFiles.error };
        const fileEntries = scannedFiles.value;
        const mappedFiles: Array<{
            sourcePath: string;
            targetPath: string;
            contentHash: string | null;
            mtimeMs: number;
        }> = [];
        for (const entry of fileEntries) {
            if (VfsExcludePrefixes.isPathExcluded(entry.path, excludePrefixes)) {
                continue;
            }
            const relative = Path.relative(from.pathPrefix, entry.path);
            if (!relative.ok) return { kind: "failed", error: relative.error };
            if (relative.value.length === 0) {
                continue;
            }
            const mapped = mapPath ? mapPath(relative.value) : relative.value;
            const targetJoin = Path.join(to.pathPrefix, mapped);
            if (!targetJoin.ok) return { kind: "failed", error: targetJoin.error };
            mappedFiles.push({
                sourcePath: entry.path,
                targetPath: targetJoin.value,
                contentHash: entry.contentHash,
                mtimeMs: entry.mtimeMs,
            });
        }

        const blobFiles = mappedFiles.filter((f) => f.contentHash != null);
        const plainFiles = mappedFiles.filter((f) => f.contentHash == null);

        // --- blob 共享文件：批量路径（同库复制时全部 blob 已存在）---
        if (blobFiles.length > 0) {
            const hashes = [...new Set(blobFiles.map((f) => f.contentHash!))];
            let allBlobsExist = true;
            if (contentStore != null) {
                const existingBlobs = await contentStore.findExistingBlobHashes(hashes);
                allBlobsExist = hashes.every((h) => existingBlobs.has(h));
            }

            if (allBlobsExist) {
                // 快路径：批量检查目标存在 + 批量 INSERT（新建行 head_version 占位 1，
                // 链尾播种点重指向全局号）
                const targetPaths = blobFiles.map((f) => f.targetPath);
                const existingTargets = await repo.findExistingPaths(targetPaths);
                if (!existingTargets.ok) return { kind: "failed", error: existingTargets.error };
                const newEntries = blobFiles
                    .filter((f) => !existingTargets.value.has(f.targetPath))
                    .map((f) => ({
                        path: f.targetPath,
                        contentHash: f.contentHash!,
                        headVersion: 1,
                        mtimeMs: f.mtimeMs,
                    }));
                // 批量 INSERT 是单个原子段：入口判一次停，按批量文件数记账让路。
                const batchInterrupted = await checkpointFiles(progress, hooks, newEntries.length);
                if (batchInterrupted != null) return batchInterrupted;
                if (newEntries.length > 0) {
                    const inserted = await repo.batchInsertFileEntriesWithHash(newEntries);
                    if (!inserted.ok) return { kind: "failed", error: inserted.error };
                }
                // 已存在的目标用逐条 update（tree-copy 到清空 scope 时不会走到）
                for (const f of blobFiles.filter((f) => existingTargets.value.has(f.targetPath))) {
                    const interrupted = await checkpointFiles(progress, hooks);
                    if (interrupted != null) return interrupted;
                    const found = await repo.findByPath(f.targetPath);
                    if (!found.ok) return { kind: "failed", error: found.error };
                    const updated = await repo.updateWithContentHash(f.targetPath, f.contentHash!, (found.value?.version ?? 0) + 1);
                    if (!updated.ok) return { kind: "failed", error: updated.error };
                }
            } else {
                // 慢路径：部分 blob 缺失，回退逐条处理
                const plainMap = await VfsTreeCopy.resolvePlainContentMap(repo, from.pathPrefix);
                if (!plainMap.ok) return { kind: "failed", error: plainMap.error };
                for (const f of blobFiles) {
                    const interrupted = await checkpointFiles(progress, hooks);
                    if (interrupted != null) return interrupted;
                    if (contentStore != null) {
                        await contentStore.ensureBlob(f.contentHash!, plainMap.value.get(f.sourcePath) ?? null);
                    }
                    const existing = await repo.findByPath(f.targetPath);
                    if (!existing.ok) return { kind: "failed", error: existing.error };
                    if (existing.value == null) {
                        const inserted = await repo.insertWithContentHash(f.targetPath, f.contentHash!);
                        if (!inserted.ok) return { kind: "failed", error: inserted.error };
                    } else {
                        const updated = await repo.updateWithContentHash(f.targetPath, f.contentHash!, existing.value.version + 1);
                        if (!updated.ok) return { kind: "failed", error: updated.error };
                    }
                }
            }
        }

        // --- 无 hash 文件：回退 scanContents 取明文逐条写入 ---
        if (plainFiles.length > 0) {
            const plainMap = await VfsTreeCopy.resolvePlainContentMap(repo, from.pathPrefix);
            if (!plainMap.ok) return { kind: "failed", error: plainMap.error };
            for (const f of plainFiles) {
                const interrupted = await checkpointFiles(progress, hooks);
                if (interrupted != null) return interrupted;
                const content = plainMap.value.get(f.sourcePath);
                if (content == null) {
                    continue;
                }
                const existing = await repo.findByPath(f.targetPath);
                if (!existing.ok) return { kind: "failed", error: existing.error };
                if (existing.value == null) {
                    const inserted = await repo.insert(f.targetPath, content);
                    if (!inserted.ok) return { kind: "failed", error: inserted.error };
                } else {
                    const updated = await repo.update(f.targetPath, content, existing.value.version + 1);
                    if (!updated.ok) return { kind: "failed", error: updated.error };
                }
            }
        }
        return { kind: "completed", value: undefined };
    },

    /**
   * Replaces the target VFS subtree: delete `toPathPrefix` then copy from source。
   *
   * 统一路径 + 全局发号形态下目标前缀的旧版本行不再原地清扫（它们是这些路径
   * 的文件历史，回收统一交 version-cleanup 现算）；`revisions` 传入时拷贝后由
   * LiveHeadRevisionSeeder 播种目标树并重指向 head。
   *
   * `options.hooks` 透传给 {@link VfsTreeCopy.copyTree}：中断沿 `Outcome.cancelled` /
   * `Outcome.replaced` 返回，调用方事务边界转 `createAbortError()` 触发回滚。
   */
    async replaceSubtree(p: VfsTreeCopyParams): Promise<Outcome<void>> {
        const { repo, to } = p;
        const excludePrefixes = VfsTreeCopy.resolveExcludePrefixes(p.excludePrefixes);
        const deleted = await VfsTreeCopy.deletePrefix(repo, to.pathPrefix, excludePrefixes);
        if (!deleted.ok) return { kind: "failed", error: deleted.error };
        const copied = await VfsTreeCopy.copyTree(p);
        if (copied.kind !== "completed") return copied;
        if (p.revisions != null) {
            const seeded = await LiveHeadRevisionSeeder.seedUnderPrefix({ entryRepo: repo, revisionRepo: p.revisions, pathPrefix: to.pathPrefix, contentStore: p.contentStore, excludePrefixes, source: "system" });
            if (!seeded.ok) return { kind: "failed", error: seeded.error };
        }
        return { kind: "completed", value: undefined };
    },

    /**
   * Deletes all vfs entries under a path prefix.
   *
   * @remarks 走 {@link VfsEntryRepository.deleteRecursiveIfAny}：先用 listEntriesUnderPrefix
   * 探测，空 prefix 静默返回（不抛 vfsNotFound），非空则一条范围 DELETE 清掉整棵子树。
   * `excludePrefixes` 非空时跳过排除前缀下的条目（隔离豁免），退回逐条删除路径。
   */
    async deletePrefix(repo: VfsEntryRepository, prefix: string, excludePrefixes?: readonly string[]): Promise<Result<void, AppError>> {
        const excludes = excludePrefixes ?? [];
        const base = Path.stripTrailingSlash(prefix);
        if (excludes.length === 0) {
            // 无排除前缀时走批量快路径（一条范围 DELETE 清整棵子树）。
            const deleted = await repo.deleteRecursiveIfAny(base);
            return deleted.map(() => undefined);
        }
        const entries = await repo.listEntriesUnderPrefix(base);
        const sorted = [...entries].sort((a, b) => b.path.length - a.path.length);
        for (const entry of sorted) {
            if (VfsExcludePrefixes.isPathExcluded(entry.path, excludes)) {
                continue;
            }
            // 祖先目录也保留：排除子树里的 entry 不删，承载它的目录层级不能删，
            // 否则会因「目录非空」失败。
            if (excludes.length > 0 && VfsExcludePrefixes.isPathAncestorOfExcluded(entry.path, excludes)) {
                continue;
            }
            const deleted = await repo.delete(entry.path, { recursive: false });
            if (!deleted.ok) return Result.err(deleted.error);
        }
        return Result.ok(undefined);
    },
} as const;
