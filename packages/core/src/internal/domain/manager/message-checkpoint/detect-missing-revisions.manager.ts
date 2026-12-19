/**
 * 回滚前检测 checkpoint 记录指向的 revision 是否缺失。
 *
 * 统一路径 + 全局发号形态下 revision 按 `(path, version)` 寻址（记录条目即
 * 相对路径 + 版本号，寻址键与指针表时代无关）；checkpoint 记录不再带 entryId，
 * 「checkpoint 指针与 live 不同源」的旧分支随指针表消亡。
 *
 * @module domain/manager/message-checkpoint/detect-missing-revisions
 */

import type { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { VfsRevisionPort } from "@/internal/domain/repository/vfs/port/vfs-revision.port.js";
import { SqliteVfsRevisionRepository } from "@/internal/domain/repository/vfs/impl/sqlite-vfs-revision.repository.js";

/** `MissingRevisions.findPointers` 的定位参数。 */
export type FindMissingRevisionParams = {
    readonly targetTree: ReadonlyMap<string, number>;
    readonly pathsToReconcile: Iterable<string>;
    /** 测试接缝：批量查询断言用假仓储类（构造第一个参数收模板）；生产缺省走行表仓储。 */
    readonly revisionRepoClass?: new (tdbcTemplate: TdbcTemplate) => VfsRevisionPort;
};

/** 回滚前缺失 revision 检测（原 MissingRevisions 对象字面量补成类，登记内部行 missingRevisions——对象装配拍板②）。 */
export class MissingRevisions {
    /** 只读取件通道（plan 段按根连接取仓储，内部行 repos）。 */
    private get repos() { return CoreContainer.get("repositoryManager"); }

    /**
   * 扫描待 reconcile 路径，找出目标树中 revision 行不存在的路径。
   *
   * @remarks 仅检查 `targetTree` 中有版本指针的路径；待删除路径（不在 targetTree）不参与检测。
   *   生产只在本回滚 plan 段（事务外）调用，仓储经内部行 repos 按类取；
   *   `revisionRepoClass` 是测试锁「批量查询而非逐条点查」的接缝（D.2 测试钩子先例）。
   * nm-style: keep-public — 本类登记内部行 missingRevisions（对象装配拍板②，D.2 表点名归位），
   * 生产唯一调用方经行表取件调用，不内联进 rollback-flow。
   */
    async findPointers(p: FindMissingRevisionParams): Promise<Result<string[], AppError>> {
        const { targetTree, pathsToReconcile } = p;
        const revisionRepo = this.repos.get(p.revisionRepoClass ?? SqliteVfsRevisionRepository);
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

        const metas = await revisionRepo.queryByParams({ pairs });
        if (!metas.ok) {
            return Result.err(metas.error);
        }
        const existing = new Set(metas.value.map((row) => `${row.path}:${row.version}`));
        return Result.ok(pairs.filter((pair) => !existing.has(`${pair.path}:${pair.version}`)).map((pair) => pair.path));
    }
}
