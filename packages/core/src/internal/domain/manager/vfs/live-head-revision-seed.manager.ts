/**
 * 导入快路径：批量插入文件后给它们各记一版。
 *
 * 只负责「把一批内容写成条目行」；版本行一律经 VfsVersionManager.record 追加（来源记 user：导入是用户触发的写入）。
 * 由调用方在事务里取实例后调用：经 scope.get("liveHeadRevisionSeedManager") 取事务内实例，仓储自动绑定事务连接。
 *
 * @module domain/manager/vfs/live-head-revision-seed.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

export class LiveHeadRevisionSeedManager extends BaseManager {
    protected readonly row = "liveHeadRevisionSeedManager";
    /**
     * 分片批量快路径（zip / 角色卡整子树替换后的新树）：片内路径全部不存在时，
     * 「每文件 1 次 blob put + 1 条批量 INSERT entry」落条目行，再一次取号给全片记版本。
     *
     * 片内有路径已存在时返回 ok("fallback")，调用方回退 {@link LiveHeadRevisionSeedManager.insertFileSeeding}
     * （它能覆盖已有文件）；批量执行中的失败回 `Result.err`，由调用方在事务回调里交入口回滚整片。
     */
    async insertFreshFilesBatch(p: { files: ReadonlyArray<{ readonly logicalPath: string; readonly content: string }> }): Promise<Result<"fallback" | "seeded", AppError>> {
        const entryRepo = this.container.get("vfsEntryRepository");
        const contentStore = this.container.get("vfsContentStore");
        const existing = await entryRepo.findExistingPaths(p.files.map((file) => file.logicalPath));
        if (!existing.ok) {
            return Result.err(existing.error);
        }
        if (existing.value.size > 0) {
            return Result.ok("fallback");
        }
        // 父目录链一次补齐：目录行缺失会让目录规则行补不上，文件树里也看不到这个目录。
        const dirs = new Set<string>();
        for (const file of p.files) {
            const parts = file.logicalPath.split("/").filter(Boolean);
            for (let i = 1; i < parts.length; i++) {
                dirs.add(`/${parts.slice(0, i).join("/")}`);
            }
        }
        const existingDirs = await entryRepo.findExistingPaths([...dirs]);
        if (!existingDirs.ok) {
            return Result.err(existingDirs.error);
        }
        const newDirs = [...dirs].filter((dir) => !existingDirs.value.has(dir));
        if (newDirs.length > 0) {
            const insertedDirs = await entryRepo.batchInsertDirectoryEntries(newDirs);
            if (!insertedDirs.ok) {
                return Result.err(insertedDirs.error);
            }
        }
        // blob 先落（put 幂等，同内容复用同一行），条目行带上它的哈希。
        const mtimeMs = Date.now();
        const entries: Array<{ path: string; contentHash: string; headVersion: number; mtimeMs: number }> = [];
        for (const file of p.files) {
            const put = await contentStore.put(file.content);
            if (!put.ok) {
                return Result.err(put.error);
            }
            entries.push({ path: file.logicalPath, contentHash: put.value, headVersion: 0, mtimeMs });
        }
        const inserted = await entryRepo.batchInsertFileEntriesWithHash(entries);
        if (!inserted.ok) {
            return Result.err(inserted.error);
        }
        const recorded = await this.container.get("vfsVersionManager").record(p.files.map((file) => file.logicalPath), "user", "valid");
        return recorded.ok ? Result.ok("seeded") : Result.err(recorded.error);
    }

    /** 插入（或覆盖）一个文件并立刻记一版：zip / 角色卡的逐条回退路径。 */
    async insertFileSeeding(p: { logicalPath: string; content: string }): Promise<Result<{ version: number }, AppError>> {
        const written = await this.container.get("vfsManager").write(p.logicalPath, p.content);
        if (!written.ok) {
            return Result.err(written.error);
        }
        const recorded = await this.container.get("vfsVersionManager").record([p.logicalPath], "user", "valid");
        if (!recorded.ok) {
            return Result.err(recorded.error);
        }
        return Result.ok({ version: recorded.value[0]! });
    }
}
