/**
 * Restores a logical path to a specific revision (forward restore).
 *
 * 统一路径 + 全局发号形态下 revision 按 `(path, version)` 寻址（checkpoint 记录
 * 条目即寻址键）；走 resetHead 语义（不 append 新 revision），revision 表行数不
 * 回滚不增长。entry 行已被物理删除的路径按路径原位复活（rollback-restore-deleted-
 * entry，记录不再带 entryId）。
 *
 * 回滚族签名（restoreToRevision）的 deps+params 元组收成「取件口 + 通道 + 数据」：
 * 仓储经事务取件口 tx 按类取（短路路径不触碰取件口），回滚作用域 VFS（VfsRestorePort，
 * 非仓储类型）由调用点传通道身份，定位参数走 {@link RestorePathParams}；错误与结果
 * 类型真源在 manager 层（restore-path-model）。head 回补段（backfillIfNeeded）已内联
 * 回 rollback-flow 的恢复循环，不再有独立的 WithBackfill 工厂。
 *
 * 领域失败（revision / 正文缺失）一律返回 `Result`，不在函数体内 throw；
 * `VfsRestorePort` 的异常按 phase 1 端口约定原样透传。
 *
 * @module domain/manager/message-checkpoint/restore-path
 */

// legacy-port: VfsRestorePort — phase 2

import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { VfsRestorePort } from "@/internal/domain/manager/message-checkpoint/restore-path-model.manager.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { SqliteVfsRevisionRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-revision.repository.js";
import { Transactional } from "@/internal/infra/tdbc/transactional.js";
import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";
import type { RestorePathError, RestorePathOutcome, RestorePathParams } from "./restore-path-model.manager.js";

function revisionMissing(logicalPath: string, version: number): AppError {
    return new AppError("SESSION_FS_RESTORE_REVISION_MISSING", { descriptor: { key: "error.session_fs.restore_revision_missing", params: { logical_path: logicalPath, revision_version: version } }, logicalPath, revisionVersion: version });
}

async function deleteIfLive(vfs: VfsRestorePort, tx: TxRepositories, logicalPath: string): Promise<Result<"deleted", RestorePathError>> {
    // 墓碑 source 恒 "rollback"：restore 链的 vfs 取自内部行 rollbackVfs（构造零参后
    // 通道身份是 delete 的方法参数，由调用点传，不再随实例装配定）。
    const removed = await vfs.deleteInTransaction(tx, logicalPath, { source: "rollback" });
    if (!removed.ok && !AppErrorOps.is(removed.error, "VFS_NOT_FOUND")) {
        return Result.err(removed.error);
    }
    return Result.ok("deleted");
}

/**
 * restore 单路径操作对象（规格 §8.2 B8-9 的元组形态；构造参数整改：登记内部行
 * restorePathOps，构造函数清空——事务取件口与回滚 VFS 通道逐方法上传，仓储经
 * 取件口在用到的地方按类取）。
 */
export class RestorePathOps {

    /** 父目录链重建（内部行 directoryChain，原 DirectoryChain 对象字面量补成类）。 */
    private get directoryChain() { return CoreContainer.get("directoryChain"); }

    /**
   * Restores one logical path to the content/status of a stored revision.
   *
   * 事务写法定稿：唯一生产调用方在 rollback-flow 的 repos.execute 回调内，
   * `tx: TxRepositories` 直接收回调取件口（标注与事务取件口参数成对）；VFS 变更走
   * InTransaction 形态（事务外形态会在回调内再开事务，驱动抛 NESTED_TRANSACTION）。
   *
   * @remarks
   * - live head version 已等于目标 version → 直接跳过
   * - version 不等但 live `content_hash` 与目标 revision 相同 → 跳过解压与 write（T-RB1 允许 live version 高于锚点）
   * - live hash 短路与 entry 复活探测经取件口取 entryRepo，恒启用；prefetch 命中的段不触碰取件口
   * - entry 行已被物理删除时按路径原位复活（ReviveDeletedEntryOps.revive）
   */
    @Transactional
    async restoreToRevision(tx: TxRepositories, vfs: VfsRestorePort, params: RestorePathParams): Promise<Result<RestorePathOutcome, RestorePathError>> {
        const { logicalPath, version, liveHeadByPath, prefetch } = params;

        // live head 已与 checkpoint 目标 version 对齐时，正文无需再 restore。
        if (liveHeadByPath?.get(logicalPath) === version) {
            return Result.ok("skipped_same_version");
        }

        // 轻量 meta：先判 deleted / 再比 content_hash，避免无谓解压。
        // revision 按 (path, version) 寻址（统一路径 + 全局发号），entry 存在性
        // 只在最终「write vs 复活」一步需要，不影响 meta 比对。
        const meta = prefetch?.revisionMetaByKey != null ? prefetch.revisionMetaByKey.get(`${logicalPath}:${version}`) ?? null : await tx.get(SqliteVfsRevisionRepository).findMetaByPathAndVersion(logicalPath, version);
        if (meta == null) {
            return Result.err(revisionMissing(logicalPath, version));
        }
        if (meta.status === "deleted") {
            return deleteIfLive(vfs, tx, logicalPath);
        }
        if (meta.contentHash != null && meta.contentHash.length > 0) {
            let liveHash: string | null = prefetch?.liveHashByPath?.get(logicalPath) ?? null;
            if (prefetch?.liveHashByPath == null) {
                const hash = await tx.get(SqliteVfsEntryRepository).findContentHash(logicalPath);
                if (!hash.ok) return Result.err(hash.error);
                liveHash = hash.value;
            }
            if (liveHash != null && liveHash === meta.contentHash) {
                return Result.ok("skipped_same_content_hash");
            }
        }

        const rev = await tx.get(SqliteVfsRevisionRepository).findByPathAndVersion(logicalPath, version);
        if (!rev.ok) return Result.err(rev.error);
        if (rev.value == null) {
            return Result.err(revisionMissing(logicalPath, version));
        }

        if (rev.value.status === "deleted") {
            return deleteIfLive(vfs, tx, logicalPath);
        }

        // find* 已按 ContentStore 解出明文；禁止再用 ?? "" 把未解 NULL 当空串。
        if (rev.value.content == null) {
            return Result.err(revisionMissing(logicalPath, version));
        }

        // entry 行已被物理删除 → 按路径原位复活（占用清除 + entry 行重建都在 revive 内）。
        const entry = await tx.get(SqliteVfsEntryRepository).findByPath(logicalPath);
        if (!entry.ok) return Result.err(entry.error);
        if (entry.value == null) {
            // 复活已删 entry（内部行 reviveDeletedEntryOps；事务通道与 VFS 通道逐方法上传）。
            return CoreContainer.get("reviveDeletedEntryOps").revive(tx, vfs, { logicalPath, version });
        }

        const ensured = await this.directoryChain.ensure(tx, logicalPath);
        if (!ensured.ok) {
            return Result.err(ensured.error);
        }
        const reset = await vfs.resetHeadToVersionInTransaction(tx, logicalPath, version);
        if (!reset.ok) return Result.err(reset.error);
        return Result.ok("restored");
    }
}
