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

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { SqliteVfsContentStore } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-content-store.repository.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { SqliteVfsRevisionRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-revision.repository.js";
import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";
import { Transactional } from "@/internal/infra/tdbc/transactional.js";

/** `BackfillMissingRevision.backfillIfNeeded` 参数：回补定位（路径/版本）。 */
export type BackfillRevisionParams = {
    readonly logicalPath: string;
    readonly targetVersion: number;
};

/** checkpoint 缺失 revision 回补（原 BackfillMissingRevision 对象字面量补成类，登记内部行 backfillMissingRevision——对象装配拍板②）。 */
export class BackfillMissingRevision {
    /** 事务外取件通道（公开形态经内部行 repos 按根连接取仓储）。 */
    private get repos() { return CoreContainer.get("repos"); }

    /**
   * checkpoint 目标 revision 缺失时，用 live head 追加 placeholder 行，使 restore 可继续。
   *
   * @returns Result.ok 是否写入了回补行
   * @remarks 不 bump live entry 版本，仅补历史 revision 行；只落 content_hash，不 put 明文副本。
   *   事务写法定稿（同一段逻辑事务内外都要用）：公开形态经内部行 repos 按根连接取件，
   *   事务内调用走 {@link BackfillMissingRevision.backfillIfNeededInTransaction}——事务回调内
   *   禁用根连接取件（外层根连接在事务持锁期间不可用，那是死锁不是报错），两者都委托给
   *   {@link BackfillMissingRevision.backfillIfNeededVia}，仓储在方法体里经取件口按类取。
   * nm-style: keep-public — 「回补占位行」是独立语义单元：restore 链（restore-path.ts）
   * 与 backfill-baseline-checkpoints / 回滚重写共用同一回补不变量，内联会把回补口径拆散。
   */
    async backfillIfNeeded(p: BackfillRevisionParams): Promise<Result<boolean, AppError>> {
        return this.backfillIfNeededVia(this.repos, p);
    }

    /**
   * 事务内形态：rollback-flow 的 reconcile 循环在 execute 回调里调用，取件口只收回调给的那只。
   * nm-style: keep-public — D.1 三方法形态定稿：公开形态（this.repos 取件）与事务内形态（tx 取件）并列，
   * 各自委托同一私有 Via；内联会拆掉公开/事务两条取件通道。
   */
    @Transactional
    async backfillIfNeededInTransaction(tx: TxRepositories, p: BackfillRevisionParams): Promise<Result<boolean, AppError>> {
        return this.backfillIfNeededVia(tx, p);
    }

    @Transactional
    private async backfillIfNeededVia(tx: TxRepositories, p: BackfillRevisionParams): Promise<Result<boolean, AppError>> {
        const { logicalPath, targetVersion } = p;
        const revisionRepo = tx.get(SqliteVfsRevisionRepository);
        const entryRepo = tx.get(SqliteVfsEntryRepository);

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
            if (contentHash != null) {
                await tx.get(SqliteVfsContentStore).ensureBlob(contentHash, null);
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
