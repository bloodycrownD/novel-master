/**
 * VFS 文件树管理器：整树拷贝、整树替换与前缀删除。
 *
 * 拷贝统一成「先算出目标路径清单，再批量插入」：一次取回源子树条目（含规则），
 * 映射目标路径，查已存在目标，只给不存在的目标建行；不再取号也不插版本行。
 *
 * 事务范围行（CORE_SCOPE_KEYS）：事务内实例经 scope.get("vfsTreeManager") 取，
 * 容器换成事务范围容器后仓储自动绑定事务连接；方法与事务外同一签名。
 *
 * @module domain/manager/vfs/vfs-tree
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { Path } from "@/api/common/path.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

/** 树拷贝/替换参数（路径为全树绝对路径；`mapPath` 收相对路径映射到目标相对路径）。 */
export type VfsTreeCopyParams = {
    readonly from: string;
    readonly to: string;
    readonly mapPath?: (relative: string) => string;
};

export class VfsTreeManager extends BaseManager {
    protected readonly row = "vfsTreeManager";
    private get entryRepository() { return this.container.get("vfsEntryRepository"); }

    /**
     * 把 `from` 子树拷贝到 `to` 子树。
     *
     * 一次取源子树全部条目（含规则）→ 映射目标路径 → 只给不存在的目标建行；
     * 文件共享源 content_hash，拷完给新文件各记一版。
     */
    async copy(p: VfsTreeCopyParams): Promise<Result<void, AppError>> {
        const resolvedFrom = Path.normalize(p.from);
        if (!resolvedFrom.ok) {
            return Result.err(resolvedFrom.error);
        }
        const resolvedTo = Path.normalize(p.to);
        if (!resolvedTo.ok) {
            return Result.err(resolvedTo.error);
        }
        const from = resolvedFrom.value;
        const to = resolvedTo.value;
        const entryRepo = this.entryRepository;

        const entries = await entryRepo.listEntryMetaUnderPrefix(from);
        const directoryTargets: Array<{ readonly path: string; readonly ruleJson: string | null }> = [];
        const fileTargets: Array<{ readonly targetPath: string; readonly sourcePath: string; readonly mtimeMs: number; readonly ruleJson: string | null }> = [];
        for (const meta of entries) {
            if (meta.path === from) {
                continue;
            }
            const relative = Path.relative(from, meta.path);
            if (!relative.ok) {
                return Result.err(relative.error);
            }
            if (relative.value.length === 0) {
                continue;
            }
            const mapped = p.mapPath ? p.mapPath(relative.value) : relative.value;
            const targetJoin = Path.join(to, mapped);
            if (!targetJoin.ok) {
                return Result.err(targetJoin.error);
            }
            if (meta.kind === "directory") {
                directoryTargets.push({ path: targetJoin.value, ruleJson: meta.ruleJson });
            } else {
                fileTargets.push({ targetPath: targetJoin.value, sourcePath: meta.path, mtimeMs: meta.mtimeMs, ruleJson: meta.ruleJson });
            }
        }

        const sourcePaths = fileTargets.map((file) => file.sourcePath);
        const hashes = sourcePaths.length === 0 ? Result.ok(new Map<string, string | null>()) : await entryRepo.findContentHashesByPaths(sourcePaths);
        if (!hashes.ok) {
            return Result.err(hashes.error);
        }
        const mappedFiles: Array<{ readonly path: string; readonly contentHash: string; readonly mtimeMs: number; readonly ruleJson: string | null }> = [];
        for (const file of fileTargets) {
            const contentHash = hashes.value.get(file.sourcePath) ?? null;
            if (contentHash == null) {
                return Result.err(new AppError("VFS_CONTENT_CORRUPT", { detail: `source file has no content hash: ${file.sourcePath}` }));
            }
            mappedFiles.push({ path: file.targetPath, contentHash, mtimeMs: file.mtimeMs, ruleJson: file.ruleJson });
        }

        const allTargetPaths = [...directoryTargets.map((dir) => dir.path), ...mappedFiles.map((file) => file.path)];
        const existing = await entryRepo.findExistingPaths(allTargetPaths);
        if (!existing.ok) {
            return Result.err(existing.error);
        }

        const newDirectories = directoryTargets.filter((dir) => !existing.value.has(dir.path));
        if (newDirectories.length > 0) {
            const ruleByPath = new Map<string, string | null>();
            for (const dir of newDirectories) {
                ruleByPath.set(dir.path, dir.ruleJson);
            }
            const insertedDirs = await entryRepo.batchInsertDirectoryEntries(newDirectories.map((dir) => dir.path), ruleByPath);
            if (!insertedDirs.ok) {
                return Result.err(insertedDirs.error);
            }
        }

        const newFiles = mappedFiles.filter((file) => !existing.value.has(file.path));
        if (newFiles.length > 0) {
            const insertedFiles = await entryRepo.batchInsertFileEntriesWithHash(newFiles.map((file) => ({ path: file.path, contentHash: file.contentHash, headVersion: 0, mtimeMs: file.mtimeMs, ruleJson: file.ruleJson })));
            if (!insertedFiles.ok) {
                return Result.err(insertedFiles.error);
            }
            // 拷贝出来的是一个完整状态，当场给新文件各记一版（来源记 user），
            // 后面给复制出来的消息播种检查点时才有版本号可指。
            const recorded = await this.container.get("vfsVersionManager").record(newFiles.map((file) => file.path), "user", "valid");
            if (!recorded.ok) {
                return Result.err(recorded.error);
            }
        }
        return Result.ok(undefined);
    }

    /** 整树替换：先删目标子树再拷贝。 */
    async replace(p: VfsTreeCopyParams): Promise<Result<void, AppError>> {
        const removed = await this.removeTree(p.to);
        if (!removed.ok) {
            return Result.err(removed.error);
        }
        return this.copy(p);
    }

    /** 删除前缀下全部条目；前缀下没有条目时静默成功。 */
    async removeTree(path: string): Promise<Result<void, AppError>> {
        const deleted = await this.entryRepository.deleteRecursiveIfAny(Path.stripTrailingSlash(path));
        if (!deleted.ok) {
            return Result.err(deleted.error);
        }
        return Result.ok(undefined);
    }
}
