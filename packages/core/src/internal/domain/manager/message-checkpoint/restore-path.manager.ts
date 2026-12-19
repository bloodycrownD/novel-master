/**
 * Restores a logical path to a specific revision（回滚强制回退）。
 *
 * 检查点清单里的文件把条目指针指回目标版本，并真删这一版之后的版本行；
 * 目标版本是删除记录时按删除处理（真删条目与版本）。entry 行缺失时 reset 会按路径
 * 重建文件行（父目录链先补齐）。
 *
 * @module domain/manager/message-checkpoint/restore-path
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { RestorePathError, RestorePathOutcome, RestorePathParams } from "./restore-path-model.manager.js";

/** restore 单路径操作对象（登记内部行 restorePathOps）。 */
export class RestorePathOps extends BaseManager {
    protected readonly row = "restorePathOps";

    /**
     * 把单个路径回滚到检查点记录的版本：回滚强制回退（reset），条目缺失按路径重建。
     */
    // nm-style: keep-public — 回滚链路唯一单路径恢复入口，rollback-flow 经内部行调用。
    async restoreToRevision(params: RestorePathParams): Promise<Result<RestorePathOutcome, RestorePathError>> {
        const { logicalPath, version } = params;
        const target = await this.container.get("vfsRevisionRepository").queryByParams({ path: logicalPath, version });
        if (!target.ok) {
            return Result.err(target.error);
        }
        const targetRow = target.value[0] ?? null;
        if (targetRow != null) {
            if (targetRow.status === "deleted") {
                const reset = await this.container.get("vfsVersionManager").reset([], [logicalPath]);
                if (!reset.ok) {
                    return Result.err(reset.error);
                }
                return Result.ok("deleted");
            }
            const ensured = await this.container.get("directoryChain").ensure(logicalPath);
            if (!ensured.ok) {
                return Result.err(ensured.error);
            }
            const reset = await this.container.get("vfsVersionManager").reset([{ path: logicalPath, version }], []);
            if (!reset.ok) {
                return Result.err(reset.error);
            }
            return Result.ok("restored");
        }
        return Result.err(new AppError("SESSION_FS_RESTORE_REVISION_MISSING", { descriptor: { key: "error.session_fs.restore_revision_missing", params: { logical_path: logicalPath, revision_version: version } }, logicalPath, revisionVersion: version }));
    }
}
