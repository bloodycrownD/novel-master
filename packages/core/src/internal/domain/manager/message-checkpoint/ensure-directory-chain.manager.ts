/**
 * 回滚 restore 前的父目录链重建（幂等 mkdir）。
 *
 * @module domain/manager/message-checkpoint/ensure-directory-chain
 */

import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { VfsMove } from "@/internal/domain/component/vfs/vfs-move.js";
import { Path } from "@/api/common/path.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";
import { Transactional } from "@/internal/infra/tdbc/transactional.js";

/**
 * 父目录链重建失败载荷：入口路径非法、父目录被同名文件占用，以及上游
 * `Path.dirname` / `mkdirIgnoreExistingDirectory` 透传的其余路径类码。
 *
 * 非法路径原按旧实现在入口抛错；四期改为走返回值通道（错误通道迁移四期门：
 * throw x.error 清零），`RestorePathError` 已同步放宽，消费方经 `Result.err`
 * 透传，错误码数值与文案零变化。
 */
type EnsureDirectoryChainError = AppError;

/** 回滚 restore 前父目录链重建（原 DirectoryChain 对象字面量补成类，登记内部行 directoryChain——对象装配拍板②）。 */
export class DirectoryChain {
    /** restore 链的 revision-aware VFS（内部行 rollbackVfs；message-checkpoint 域不直接 import manager/vfs 类——方向守卫 R3，经本行取）。 */
    private get rollbackVfs() { return CoreContainer.get("rollbackVfs"); }

    /**
   * Creates parent directories from root down (idempotent mkdir).
   *
   * 从根往下逐级重建 `logicalPath` 的父目录链（幂等 mkdir，已存在的目录静默
   * 跳过），供回滚 restore 写盘前确保父目录在位——被删文件复活时其父目录
   * 可能已被一并删除。只应在事务回调内调用：vfs 走取值属性取内部行 rollbackVfs
   * （构造零参的共享实例），mkdir / read 一律事务内形态（回调取件口取仓储，
   * 事务外取法死锁）。
   */
    @Transactional
    async ensure(repos: TxRepositories, logicalPath: string): Promise<Result<void, EnsureDirectoryChainError>> {
        const normalized = Path.normalize(logicalPath);
        if (!normalized.ok) return Result.err(normalized.error);
        const dirs: string[] = [];
        let current = Path.dirname(normalized.value);
        while (current.ok && current.value !== "/") {
            dirs.unshift(current.value);
            current = Path.dirname(current.value);
        }
        if (!current.ok) return Result.err(current.error);
        for (const dir of dirs) {
            // mkdirIgnoreExistingDirectory 的异步壳（组件拆纯后壳住调用方）：mkdir 撞
            // ALREADY_EXISTS 时二段探测——读得文件报 NOT_A_DIRECTORY、目录幂等成功。
            const made = await this.rollbackVfs().mkdirInTransaction(repos, dir);
            if (made.ok) continue;
            if (!AppErrorOps.is(made.error, "VFS_ALREADY_EXISTS")) {
                return Result.err(made.error);
            }
            const probed = VfsMove.probeExisting(await this.rollbackVfs().readInTransaction(repos, dir), dir);
            if (!probed.ok) {
                return Result.err(probed.error);
            }
        }
        return Result.ok(undefined);
    }
}
