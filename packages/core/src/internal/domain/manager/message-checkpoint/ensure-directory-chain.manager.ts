/**
 * 回滚 restore 前的父目录链重建（幂等 mkdir）。
 *
 * @module domain/manager/message-checkpoint/ensure-directory-chain
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { VfsMove } from "@/internal/domain/component/vfs/vfs-move.js";
import { Path } from "@/api/common/path.js";
import type { VfsRestorePort } from "@/internal/domain/model/vfs/vfs-restore.js";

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
    /**
   * Creates parent directories from root down (idempotent mkdir).
   *
   * 从根往下逐级重建 `logicalPath` 的父目录链（幂等 mkdir，已存在的目录静默
   * 跳过），供回滚 restore 写盘前确保父目录在位——被删文件复活时其父目录
   * 可能已被一并删除。vfs 形参保留不收成取值属性：调用方传入的是事务回调内
   * 以 tx 取件仓储现造的 revision-aware VFS（mkdir 是纯转发 inner、不开事务，
   * 回调内安全——变更类成员才走 InTransaction 形态）。
   */
    async ensure(vfs: VfsRestorePort, logicalPath: string): Promise<Result<void, EnsureDirectoryChainError>> {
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
            const mkdir = await VfsMove.mkdirIgnoreExistingDirectory(vfs, dir);
            if (!mkdir.ok) {
                return Result.err(mkdir.error);
            }
        }
        return Result.ok(undefined);
    }
}
