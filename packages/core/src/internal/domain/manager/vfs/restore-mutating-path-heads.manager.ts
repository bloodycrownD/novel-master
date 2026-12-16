/**
 * 突变路径 head 快照与补偿回滚。
 *
 * @module domain/manager/vfs/restore-mutating-path-heads
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { Path } from "@/api/common/path.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";
import type { VfsEntryMeta } from "@/api/model/vfs/vfs-entry-meta.js";

/** 补偿链用的 VFS 窄切片（读、列树、建目录、写文件）。 */
type VfsHeadOps = Pick<VfsManager, "read" | "tree" | "mkdir" | "write" | "ensureDir">;

/** 起始 head 快照：路径不存在。 */
type MutatingPathHeadAbsent = {
    readonly kind: "absent";
    readonly path: string;
};

/** 起始 head 快照：路径存在。 */
type MutatingPathHeadPresent = {
    readonly kind: "present";
    readonly path: string;
    readonly content: string;
    readonly version: number;
};

/** 起始 head 快照：目录（含子树文件 head version；version 0 的文件保存正文）。 */
type MutatingPathHeadDirectory = {
    readonly kind: "directory";
    readonly path: string;
    readonly files: readonly {
        readonly path: string;
        readonly version: number;
        readonly content?: string;
    }[];
};

/** 单路径 head 快照。 */
type MutatingPathHeadSnapshot = MutatingPathHeadAbsent | MutatingPathHeadPresent | MutatingPathHeadDirectory;

/** restore 阶段聚合错误（保留 CompositeError 的多 cause 语义）。 */
export class MutatingPathRestoreCompositeError extends AppError<"VFS_RESTORE_FAILED"> {
    readonly causes: readonly unknown[];

    constructor(causes: readonly unknown[]) {
        super("VFS_RESTORE_FAILED", { detail: "mutating path restore failed", causes });
        this.name = "MutatingPathRestoreCompositeError";
        this.causes = causes;
    }
}

async function captureDirectorySnapshot(vfs: VfsHeadOps, path: string, entries: readonly VfsEntryMeta[]): Promise<MutatingPathHeadDirectory> {
    const files: MutatingPathHeadDirectory["files"][number][] = [];
    for (const entry of entries) {
        if (entry.kind !== "file") {
            continue;
        }
        if (entry.version > 0) {
            files.push({ path: entry.path, version: entry.version });
            continue;
        }
        const read = await vfs.read(entry.path);
        files.push({ path: entry.path, version: entry.version, ...(read.ok ? { content: read.value.content } : {}) });
    }
    return { kind: "directory", path, files };
}

export const MutatingPathHeads = {
    /**
     * 读取 mutating paths 当前 head，供 executeOp 失败时回滚。
     */
    // nm-style: keep-public — 与 restore 构成捕获/恢复配对：两半共享同一份 MutatingPathHeadSnapshot 形状契约，配对半边的生产入口在 user-vfs-turn 管理器；内联会把捕获管线搬进调用点、拆散配对形状。
    async captureSnapshots(vfs: VfsHeadOps, paths: readonly string[]): Promise<Result<Map<string, MutatingPathHeadSnapshot>, AppError>> {
        const snapshots = new Map<string, MutatingPathHeadSnapshot>();
        for (const path of paths) {
            const read = await vfs.read(path);
            if (read.ok) {
                snapshots.set(path, { kind: "present", path, content: read.value.content, version: read.value.version });
                continue;
            }
            // IS_DIRECTORY：路径有 directory 行（空目录也是真实目录），采集子树文件 head。
            if (read.error.key === "VFS_IS_DIRECTORY") {
                const entries = await vfs.tree(path);
                if (!entries.ok) {
                    return Result.err(entries.error);
                }
                snapshots.set(path, await captureDirectorySnapshot(vfs, path, entries.value));
                continue;
            }
            if (read.error.key !== "VFS_NOT_FOUND") {
                return Result.err(read.error);
            }
            const entries = await vfs.tree(path);
            if (entries.ok) {
                if (entries.value.length > 0) {
                    snapshots.set(path, await captureDirectorySnapshot(vfs, path, entries.value));
                } else {
                    snapshots.set(path, { kind: "absent", path });
                }
                continue;
            }
            if (entries.error.key !== "VFS_NOT_FOUND") {
                return Result.err(entries.error);
            }
            snapshots.set(path, { kind: "absent", path });
        }
        return Result.ok(snapshots);
    },

    /**
     * 将给定 paths 恢复为 snapshots 中记录的起始 head（强制回退，丢弃历史真删）。
     * 多路径失败聚合成 `VFS_RESTORE_FAILED`。
     */
    async restore(vfs: VfsHeadOps, snapshots: ReadonlyMap<string, MutatingPathHeadSnapshot>, paths: readonly string[]): Promise<Result<void, AppError>> {
        const errors: unknown[] = [];
        const versionManager = CoreContainer.get("vfsVersionManager");
        for (const path of paths) {
            const snapshot = snapshots.get(path);
            if (snapshot == null) {
                continue;
            }
            if (snapshot.kind === "absent") {
                const wiped = await versionManager.reset([], [path]);
                if (!wiped.ok) {
                    errors.push(wiped.error);
                }
                continue;
            }
            if (snapshot.kind === "present") {
                if (snapshot.version > 0) {
                    const reset = await versionManager.reset([{ path: snapshot.path, version: snapshot.version }], []);
                    if (!reset.ok) {
                        errors.push(reset.error);
                    }
                    continue;
                }
                const wiped = await versionManager.reset([], [snapshot.path]);
                if (!wiped.ok) {
                    errors.push(wiped.error);
                    continue;
                }
                const written = await vfs.write(snapshot.path, snapshot.content);
                if (!written.ok) {
                    errors.push(written.error);
                }
                continue;
            }
            if (snapshot.files.length === 0) {
                const wiped = await versionManager.reset([], [snapshot.path]);
                if (!wiped.ok) {
                    errors.push(wiped.error);
                    continue;
                }
                const made = await vfs.mkdir(snapshot.path);
                if (!made.ok && made.error.key !== "VFS_ALREADY_EXISTS") {
                    errors.push(made.error);
                }
                continue;
            }
            const ensured = await vfs.ensureDir(snapshot.path);
            if (!ensured.ok) {
                errors.push(ensured.error);
                continue;
            }
            const snapshotPaths = new Set(snapshot.files.map((file) => file.path));
            const removedPaths = new Set<string>();
            const listed = await vfs.tree(snapshot.path);
            if (listed.ok) {
                for (const entry of listed.value) {
                    if (entry.kind === "file" && !snapshotPaths.has(entry.path)) {
                        removedPaths.add(entry.path);
                    }
                }
            } else if (listed.error.key !== "VFS_NOT_FOUND") {
                errors.push(listed.error);
                continue;
            }
            const entries: Array<{ readonly path: string; readonly version: number }> = [];
            const zeroVersionFiles: Array<{ readonly path: string; readonly content: string }> = [];
            for (const file of snapshot.files) {
                if (file.version > 0) {
                    entries.push({ path: file.path, version: file.version });
                    continue;
                }
                removedPaths.add(file.path);
                zeroVersionFiles.push({ path: file.path, content: file.content ?? "" });
            }
            if (entries.length > 0) {
                const resetEntries = await versionManager.reset(entries, []);
                if (!resetEntries.ok) {
                    errors.push(resetEntries.error);
                    continue;
                }
            }
            if (removedPaths.size > 0) {
                const resetRemoved = await versionManager.reset([], [...removedPaths]);
                if (!resetRemoved.ok) {
                    errors.push(resetRemoved.error);
                    continue;
                }
            }
            for (const file of zeroVersionFiles) {
                const parent = Path.dirname(file.path);
                if (parent.ok) {
                    const parentReady = await vfs.ensureDir(parent.value);
                    if (!parentReady.ok) {
                        errors.push(parentReady.error);
                        continue;
                    }
                }
                const written = await vfs.write(file.path, file.content);
                if (!written.ok) {
                    errors.push(written.error);
                }
            }
        }
        if (errors.length > 0) {
            return Result.err(new MutatingPathRestoreCompositeError(errors));
        }
        return Result.ok(undefined);
    },
} as const;
