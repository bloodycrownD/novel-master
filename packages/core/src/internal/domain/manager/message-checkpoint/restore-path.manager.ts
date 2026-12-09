/**
 * Restores a logical path to a specific revision (forward restore).
 *
 * 统一路径 + 全局发号形态下 revision 按 `(path, version)` 寻址（checkpoint 记录
 * 条目即寻址键）；走 resetHead 语义（不 append 新 revision），revision 表行数不
 * 回滚不增长。entry 行已被物理删除的路径按路径原位复活（rollback-restore-deleted-
 * entry，记录不再带 entryId）。
 *
 * 回滚族签名（restoreToRevision / restoreToRevisionWithBackfill）的 deps+params
 * 元组收成 {@link createRestorePathOps} / {@link createRestorePathWithBackfillOps}
 * 的 deps 绑死对象，调用点只传 params（§8.2 B8-9 B 组总纲 ③）；deps 类型真源在
 * manager 层（restore-path-model），唯一生产消费方 rollback-flow 在事务回调内按
 * tx 现建（§8.2 B10 同批适配）。
 *
 * 领域失败（revision / 正文缺失）一律返回 `Result`，不在函数体内 throw；
 * `VfsRestorePort` 的异常按 phase 1 端口约定原样透传。
 *
 * @module domain/manager/message-checkpoint/restore-path
 */

// legacy-port: VfsRestorePort — phase 2

import type { VfsEntryRepository } from "@/internal/domain/repo/vfs/port/vfs-entry.port.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { SqliteVfsContentStore } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-content-store.repository.js";
import { BackfillMissingRevision } from "./backfill-missing-revision.manager.js";
import { createReviveDeletedEntryOps } from "./revive-deleted-entry.manager.js";
import { DirectoryChain } from "./ensure-directory-chain.manager.js";
import type { RestorePathDeps, RestorePathError, RestorePathOutcome, RestorePathParams } from "./restore-path-model.manager.js";

/** {@link createRestorePathWithBackfillOps} 依赖：restore 底座 + 必填 entryRepo + 事务连接。 */
type RestorePathWithBackfillDeps = Pick<RestorePathDeps, "vfs" | "revisionRepo"> & {
    readonly entryRepo: VfsEntryRepository;
    /** 事务连接：回补段用它现造 content store（调用方必须已在 conn.transaction 内）。 */
    readonly tx: TdbcConnection;
};

/** deps 绑死后的回补 restore ops（规格 §8.2 B8-9：元组收闭包、调用点只传 params）。 */
export interface RestorePathWithBackfillOps {
    /**
   * 缺失 revision 时先回补 placeholder，再执行严格 restore。
   *
   * @returns 是否对该 path 执行了 head 回补，以及 restore 结局
   */
    restoreToRevisionWithBackfill(params: RestorePathParams): Promise<Result<{ backfilled: boolean; outcome: RestorePathOutcome }, RestorePathError>>;
}

function revisionMissing(logicalPath: string, version: number): AppError {
    return new AppError("SESSION_FS_RESTORE_REVISION_MISSING", { descriptor: { key: "error.session_fs.restore_revision_missing", params: { logical_path: logicalPath, revision_version: version } }, logicalPath, revisionVersion: version });
}

async function deleteIfLive(vfs: RestorePathDeps["vfs"], logicalPath: string): Promise<Result<"deleted", RestorePathError>> {
    const removed = await vfs.delete(logicalPath);
    if (!removed.ok && !AppErrorOps.is(removed.error, "VFS_NOT_FOUND")) {
        return Result.err(removed.error);
    }
    return Result.ok("deleted");
}

/** deps 绑死后的 restore 单路径 ops（规格 §8.2 B8-9：元组收闭包、调用点只传 params）。 */
export interface RestorePathOps {
    /**
   * Restores one logical path to the content/status of a stored revision.
   *
   * @remarks
   * - live head version 已等于目标 version → 直接跳过
   * - version 不等但 live `content_hash` 与目标 revision 相同 → 跳过解压与 write（T-RB1 允许 live version 高于锚点）
   * - 绑定了 `deps.entryRepo` 时才启用 hash 短路；未绑则退化为全量 find + write
   * - entry 行已被物理删除时按路径原位复活（ReviveDeletedEntryOps.revive）
   */
    restoreToRevision(params: RestorePathParams): Promise<Result<RestorePathOutcome, RestorePathError>>;
}

// nm-style: keep-public — 回滚族 ops 工厂（元组收闭包、事务作用域内现建一次可复用），实现体不能内联进调用方。
// nm-style: keep-bare — 规格 §8.2 B8-9 指名的回滚族 ops 工厂，与 createBackfillRunnerOps / createMessageForkOps 同款裸函数形态；唯一生产消费方 rollback-flow 事务内按 tx 现建。
/** 构造 restore 单路径 ops：restore 底座元组闭包绑死，调用点只传 params。 */
export function createRestorePathOps(deps: RestorePathDeps): RestorePathOps {
    const { vfs, revisionRepo, entryRepo, contentStore } = deps;
    return {
        async restoreToRevision(params) {
            const { logicalPath, version, liveHeadByPath, prefetch } = params;

            // live head 已与 checkpoint 目标 version 对齐时，正文无需再 restore。
            if (liveHeadByPath?.get(logicalPath) === version) {
                return Result.ok("skipped_same_version");
            }

            // 轻量 meta：先判 deleted / 再比 content_hash，避免无谓解压。
            // revision 按 (path, version) 寻址（统一路径 + 全局发号），entry 存在性
            // 只在最终「write vs 复活」一步需要，不影响 meta 比对。
            const meta = prefetch?.revisionMetaByKey != null ? prefetch.revisionMetaByKey.get(`${logicalPath}:${version}`) ?? null : await revisionRepo.findMetaByPathAndVersion(logicalPath, version);
            if (meta == null) {
                return Result.err(revisionMissing(logicalPath, version));
            }
            if (meta.status === "deleted") {
                return deleteIfLive(vfs, logicalPath);
            }
            if (entryRepo != null && meta.contentHash != null && meta.contentHash.length > 0) {
                let liveHash: string | null = prefetch?.liveHashByPath?.get(logicalPath) ?? null;
                if (prefetch?.liveHashByPath == null) {
                    const hash = await entryRepo.findContentHash(logicalPath);
                    if (!hash.ok) return Result.err(hash.error);
                    liveHash = hash.value;
                }
                if (liveHash != null && liveHash === meta.contentHash) {
                    return Result.ok("skipped_same_content_hash");
                }
            }

            const rev = await revisionRepo.findByPathAndVersion(logicalPath, version);
            if (!rev.ok) return Result.err(rev.error);
            if (rev.value == null) {
                return Result.err(revisionMissing(logicalPath, version));
            }

            if (rev.value.status === "deleted") {
                return deleteIfLive(vfs, logicalPath);
            }

            // find* 已按 ContentStore 解出明文；禁止再用 ?? "" 把未解 NULL 当空串。
            if (rev.value.content == null) {
                return Result.err(revisionMissing(logicalPath, version));
            }

            // entry 行已被物理删除 → 按路径原位复活（占用清除 + entry 行重建都在 revive 内）。
            if (entryRepo != null) {
                const entry = await entryRepo.findByPath(logicalPath);
                if (!entry.ok) return Result.err(entry.error);
                if (entry.value == null) {
                    return createReviveDeletedEntryOps({ vfs, entryRepo, revisionRepo, contentStore }).revive({ logicalPath, version });
                }
            }

            const ensured = await DirectoryChain.ensure(vfs, logicalPath);
            if (!ensured.ok) {
                return Result.err(ensured.error);
            }
            const reset = await vfs.resetHeadToVersion(logicalPath, version);
            if (!reset.ok) return Result.err(reset.error);
            return Result.ok("restored");
        },
    };
}

// nm-style: keep-public — 回滚族 ops 工厂（元组收闭包、事务作用域内现建一次可复用），实现体不能内联进调用方。
// nm-style: keep-bare — 规格 §8.2 B8-9 指名的回滚族 ops 工厂，与 createBackfillRunnerOps / createMessageForkOps 同款裸函数形态；唯一生产消费方 rollback-flow 事务内按 tx 现建。
/** 构造回补 restore ops：restore 底座 + tx 元组闭包绑死，调用点只传 params。 */
export function createRestorePathWithBackfillOps(deps: RestorePathWithBackfillDeps): RestorePathWithBackfillOps {
    const { vfs, revisionRepo, entryRepo, tx } = deps;
    return {
        async restoreToRevisionWithBackfill(params) {
            const { logicalPath, version, liveHeadByPath, prefetch } = params;
            if (liveHeadByPath?.get(logicalPath) === version) {
                return Result.ok({ backfilled: false, outcome: "skipped_same_version" });
            }

            const contentStore = new SqliteVfsContentStore(tx);
            // 回补占位行：(path, version) 行缺才补；entry 存在性由 backfillIfNeeded 内部
            // 探测（file 行 → active 补 live hash，否则补 deleted 墓碑），不再有 entryId 门。
            const backfilled = await BackfillMissingRevision.backfillIfNeeded({ revisionRepo, entryRepo, contentStore, logicalPath, targetVersion: version });
            if (!backfilled.ok) return Result.err(backfilled.error);
            const outcome = await createRestorePathOps({ vfs, revisionRepo, entryRepo, contentStore }).restoreToRevision({ logicalPath, version, liveHeadByPath, prefetch });
            if (!outcome.ok) {
                return Result.err(outcome.error);
            }
            return Result.ok({ backfilled: backfilled.value, outcome: outcome.value });
        },
    };
}
