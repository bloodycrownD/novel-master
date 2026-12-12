/**
 * 回滚复活已被物理删除的 entry（rollback-restore-deleted-entry）。
 *
 * 删除文件写 status='deleted' 墓碑 revision 后物理 DELETE vfs_entry 行。回滚到
 * 「entry 尚在」的 checkpoint 时按路径原位重建 entry 行，使历史版本重新可挂 live
 * head——统一路径模型下恢复一律按路径进行，恢复链按路径定位目标。
 *
 * revive 的 deps+params 元组收成 {@link ReviveDeletedEntryOps} 的 deps 绑死
 * 对象，调用点只传 params（§8.2 B8-9 B 组总纲 ③）；deps 类型真源在 manager 层
 * （restore-path-model），生产消费方 RestorePathOps 的 entry 缺失分支现建。
 *
 * 领域失败（revision / 正文 / blob 缺失）一律返回 `Result`，不在函数体内
 * throw；`VfsRestorePort` 的异常按 phase 1 端口约定原样透传。
 *
 * @module domain/manager/message-checkpoint/revive-deleted-entry
 */

// legacy-port: VfsRestorePort — phase 2

import type { VfsEntryRepository } from "@/internal/domain/repo/vfs/port/vfs-entry.port.js";
import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { CoreInternal } from "@/api/registry/core-internal.js";
import { Transactional } from "@/internal/infra/tdbc/transactional.js";
import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";
import type { RestorePathDeps, RestorePathError, RestorePathOutcome, RestorePathParams } from "./restore-path-model.manager.js";

/** {@link ReviveDeletedEntryOps} 依赖：restore 底座里 revive 必需的三项 + 必填 entryRepo。构造参数整改后由调用方逐方法上传。 */
export type ReviveDeletedEntryDeps = Pick<RestorePathDeps, "vfs" | "revisionRepo" | "contentStore"> & {
    readonly entryRepo: VfsEntryRepository;
};

/** revive 定位参数：恢复一律按路径（统一路径 + 全局发号，checkpoint
 * 记录不再带 entryId）；事务取件口 `tx: TxRepositories` 由方法直收（事务写法定稿②）。 */
type ReviveDeletedEntryParams = Pick<RestorePathParams, "logicalPath" | "version">;

/** 复活操作对象（规格 §8.2 B8-9 的元组形态；构造参数整改：登记内部行 reviveDeletedEntryOps，构造函数清空——事务通道由调用方逐方法上传）。 */
export class ReviveDeletedEntryOps {

    /** 父目录链重建（内部行 directoryChain，原 DirectoryChain 对象字面量补成类）。 */
    private get directoryChain() { return CoreInternal.get("directoryChain"); }

    /**
   * 按路径复活已删 entry 并把 live head 拨回目标 version。
   *
   * 步骤：
   * 1. 按 (path, version) 查目标 revision；行缺失 → 返回 restore-missing（真缺，降级）；
   * 2. 目标 revision 是 deleted 态（backfill 回补的墓碑等）→ 按删除语义处理；
   * 3. 路径被新 entry 占用（删除后同路径重建场景）→ 先墓碑删掉新 entry，
   *    tail 期新建的同路径文件被回退；
   * 4. put 幂等保 blob → 重建父目录链 → 按路径重建 entry 行（无 ref_count 账本，
   *    引用判定交 version-cleanup 现算）。
   *
     * @remarks 占用探测直查 DB（不信 prefetch）：复活场景的路径本就不在 live heads
     *          快照内；直查还能兜住快照过时的边界。事务写法定稿：唯一生产调用方
     *          RestorePathOps 在 rollback-flow 的事务回调内，`tx: TxRepositories`
     *          直接收回调取件口（标注与事务取件口参数成对），VFS 变更走 InTransaction
     *          形态（事务外形态会在回调内再开事务，驱动抛 NESTED_TRANSACTION）。
     *
     * nm-style: keep-public — 「复活已删 entry」是独立语义单元：RestorePathOps 的 entry 缺失分支与测试共用同一复活不变量（占用清除 + entry 重建 + head 拨回），内联会把回滚恢复口径拆散（同 BackfillMissingRevision.backfillIfNeeded 先例）。
     */
    @Transactional
    async revive(tx: TxRepositories, deps: ReviveDeletedEntryDeps, params: ReviveDeletedEntryParams): Promise<Result<RestorePathOutcome, RestorePathError>> {
        const { vfs, entryRepo, revisionRepo, contentStore } = deps;
        const { logicalPath, version } = params;

        const meta = await revisionRepo.findMetaByPathAndVersion(logicalPath, version);
        if (meta == null) {
            // revision 真缺（非 entry 缺）：维持降级语义。
            return Result.err(new AppError("SESSION_FS_RESTORE_REVISION_MISSING", { descriptor: { key: "error.session_fs.restore_revision_missing", params: { logical_path: logicalPath, revision_version: version } }, logicalPath, revisionVersion: version }));
        }
        if (meta.status === "deleted") {
            // 防御：checkpoint 只 capture live head，正常不指向 deleted 态；
            // revisionHeadBackfill 对 entry 已删场景回补的 deleted 墓碑会落到这里——
            // 目标即删除态，路径上不留文件。
            const removed = await vfs.deleteInTransaction(tx, logicalPath, { source: "rollback" });
            if (!removed.ok && !AppErrorOps.is(removed.error, "VFS_NOT_FOUND")) {
                return Result.err(removed.error);
            }
            return Result.ok("deleted");
        }

        const rev = await revisionRepo.findByPathAndVersion(logicalPath, version);
        if (!rev.ok) return Result.err(rev.error);
        if (rev.value == null || rev.value.content == null) {
            // 与 restoreToRevision 正常分支同口径：active 行无正文无法恢复。
            return Result.err(new AppError("SESSION_FS_RESTORE_REVISION_MISSING", { descriptor: { key: "error.session_fs.restore_revision_missing", params: { logical_path: logicalPath, revision_version: version } }, logicalPath, revisionVersion: version }));
        }

        // 路径被新 entry 占用（删除后同路径重建）：先墓碑删掉新 entry。
        // 语义口径「回滚后工作区正文 = 目标检查点完成态」——旧内容回来、tail 期
        // 新建的同路径文件被回退；新 entry 的 revision 历史保留在其 entryId 下。
        const occupied = await entryRepo.findByPath(logicalPath);
        if (!occupied.ok) return Result.err(occupied.error);
        if (occupied.value != null) {
            // 墓碑 source 恒 "rollback"（restore 链的 vfs 取自内部行 rollbackVfs，通道身份由调用点传）。
            const removed = await vfs.deleteInTransaction(tx, logicalPath, { source: "rollback" });
            if (!removed.ok && !AppErrorOps.is(removed.error, "VFS_NOT_FOUND")) {
                return Result.err(removed.error);
            }
        }

        // put 幂等：blob 正常由 revision 触发器维护在位，这里确保复活 entry 的
        // content_hash 有 blob 可解，并回取权威 hash（对齐 resetHeadToVersion）。
        const contentHash = contentStore ? await contentStore.put(rev.value.content) : meta.contentHash;
        if (contentHash == null || contentHash.length === 0) {
            return Result.err(new AppError("SESSION_FS_RESTORE_REVISION_MISSING", { descriptor: { key: "error.session_fs.restore_revision_missing", params: { logical_path: logicalPath, revision_version: version } }, logicalPath, revisionVersion: version }));
        }

        const ensured = await this.directoryChain.ensure(tx, logicalPath);
        if (!ensured.ok) {
            return Result.err(ensured.error);
        }
        await entryRepo.reviveEntryAtVersion({
            path: logicalPath,
            contentHash,
            headVersion: version,
            mtimeMs: rev.value.mtimeMs,
        });
        return Result.ok("restored");
    }
}
