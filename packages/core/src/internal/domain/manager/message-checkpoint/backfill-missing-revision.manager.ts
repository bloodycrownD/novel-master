/**
 * 用 live head 回补缺失的 checkpoint revision 行。
 *
 * 统一路径 + 全局发号形态下 revision 按 `(path, version)` 寻址：存在性探测走
 * `findMetaByPathAndVersion`（不解正文），回补行按 `logicalPath` 落。entry 行的
 * 存在性只决定回补形态（file 行 → active 补 live hash；不在 → deleted 墓碑），
 * 不再有外层 no-op 门——行真缺的已删路径补墓碑让 restore 走删除降级继续。
 *
 * @module domain/manager/message-checkpoint/backfill-missing-revision
 */

import type { VfsContentStore } from "@/internal/domain/repo/vfs/port/vfs-content-store.port.js";
import type { VfsEntryRepository } from "@/internal/domain/repo/vfs/port/vfs-entry.port.js";
import type { VfsRevisionRepository } from "@/internal/domain/repo/vfs/port/vfs-revision.port.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";

/** `BackfillMissingRevision.backfillIfNeeded` 参数：依赖（repo/contentStore）与回补定位（路径/版本）同对象。 */
export type BackfillRevisionParams = {
    readonly revisionRepo: VfsRevisionRepository;
    readonly entryRepo: VfsEntryRepository;
    /** 可选 content store：共享 blob 回补前执行 ensureBlob。 */
    readonly contentStore?: VfsContentStore;
    readonly logicalPath: string;
    readonly targetVersion: number;
};

/** checkpoint 缺失 revision 回补（原 BackfillMissingRevision 对象字面量补成类，登记内部行 backfillMissingRevision——对象装配拍板②）。 */
export class BackfillMissingRevision {
    /**
   * checkpoint 目标 revision 缺失时，用 live head 追加 placeholder 行，使 restore 可继续。
   *
   * @returns Result.ok 是否写入了回补行
   * @remarks 不 bump live entry 版本，仅补历史 revision 行；只落 content_hash，不 put 明文副本。
   *   参数对象里的仓储由调用方用事务回调给的 tx 现造传入（外层根连接在事务持锁期间不可用），
   *   形参保留不收成取值属性。
   * nm-style: keep-public — 「回补占位行」是独立语义单元：restore 链（restore-path.ts）
   * 与 backfill-baseline-checkpoints / 回滚重写共用同一回补不变量，内联会把回补口径拆散。
   */
    async backfillIfNeeded(p: BackfillRevisionParams): Promise<Result<boolean, AppError>> {
        const { revisionRepo, entryRepo, contentStore, logicalPath, targetVersion } = p;

        const exists = await revisionRepo.findMetaByPathAndVersion(logicalPath, targetVersion) != null;
        if (exists) {
            return Result.ok(false);
        }

        const entry = await entryRepo.findByPath(logicalPath);
        if (!entry.ok) return Result.err(entry.error);
        const mtimeMs = Date.now();

        if (entry.value != null && entry.value.entryKind === "file") {
            const hash = await entryRepo.findContentHash(logicalPath);
            if (!hash.ok) return Result.err(hash.error);
            const contentHash = hash.value;
            if (contentHash != null && contentStore != null) {
                await contentStore.ensureBlob(contentHash, null);
            }
            await revisionRepo.append({
                version: targetVersion,
                path: logicalPath,
                content: null,
                contentHash,
                status: "active",
                mtimeMs,
                source: "system",
            });
            return Result.ok(true);
        }

        await revisionRepo.append({
            version: targetVersion,
            path: logicalPath,
            content: null,
            status: "deleted",
            mtimeMs,
            source: "system",
        });
        return Result.ok(true);
    }
}
