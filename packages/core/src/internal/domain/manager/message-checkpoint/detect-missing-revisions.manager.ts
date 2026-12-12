/**
 * 回滚前检测 checkpoint 记录指向的 revision 是否缺失。
 *
 * 统一路径 + 全局发号形态下 revision 按 `(path, version)` 寻址（记录条目即
 * 相对路径 + 版本号，寻址键与指针表时代无关）；checkpoint 记录不再带 entryId，
 * 「checkpoint 指针与 live 不同源」的旧分支随指针表消亡。
 *
 * @module domain/manager/message-checkpoint/detect-missing-revisions
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import type { CheckpointRepoDeps } from "./checkpoint-repo-deps.manager.js";

/** `MissingRevisions.findPointers` 依赖（共享底座里只取 revision 一项）。 */
export type FindMissingRevisionDeps = Pick<CheckpointRepoDeps, "revisionRepo">;

/** `MissingRevisions.findPointers` 的定位参数。 */
export type FindMissingRevisionParams = {
    readonly targetTree: ReadonlyMap<string, number>;
    readonly pathsToReconcile: Iterable<string>;
};

/** 回滚前缺失 revision 检测（原 MissingRevisions 对象字面量补成类，登记内部行 missingRevisions——对象装配拍板②）。 */
export class MissingRevisions {
    /**
   * 扫描待 reconcile 路径，找出目标树中 revision 行不存在的路径。
   *
   * @remarks 仅检查 `targetTree` 中有版本指针的路径；待删除路径（不在 targetTree）不参与检测。
   *   deps 形参保留不收成取值属性：仓储由调用方按所在阶段给（plan 段按根连接现造；
   *   测试注入假仓储锁「批量查询而非逐条点查」的断言），是调用方必须给的接缝。
   */
    async findPointers(deps: FindMissingRevisionDeps, params: FindMissingRevisionParams): Promise<Result<string[], AppError>> {
        const { revisionRepo } = deps;
        const { targetTree, pathsToReconcile } = params;
        const pairs: Array<{ path: string; version: number }> = [];
        for (const logicalPath of pathsToReconcile) {
            const targetVersion = targetTree.get(logicalPath);
            if (targetVersion != null) {
                pairs.push({ path: logicalPath, version: targetVersion });
            }
        }
        if (pairs.length === 0) {
            return Result.ok([]);
        }

        const metas = await revisionRepo.findMetasByPathVersions(pairs);
        return Result.ok(pairs.filter((pair) => !metas.has(`${pair.path}:${pair.version}`)).map((pair) => pair.path));
    }
}
