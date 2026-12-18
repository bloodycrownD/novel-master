/**
 * 回滚 restore 前的父目录链重建（幂等 mkdir）。
 *
 * @module domain/manager/message-checkpoint/ensure-directory-chain
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Path } from "@/api/common/util/path.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

/**
 * 父目录链重建失败载荷：入口路径非法、父目录被同名文件占用，以及上游
 * `Path.dirname` 透传的其余路径类码，以及父目录位被同名文件占住的 VFS_NOT_A_DIRECTORY。
 *
 * 非法路径原按旧实现在入口抛错；四期改为走返回值通道（错误通道迁移四期门：
 * throw x.error 清零），`RestorePathError` 已同步放宽，消费方经 `Result.err`
 * 透传，错误码数值与文案零变化。
 */
type EnsureDirectoryChainError = AppError;

/** 回滚 restore 前父目录链重建（登记内部行 directoryChain）。 */
export class DirectoryChain extends BaseManager {
    protected readonly row = "directoryChain";

    /**
     * 从根往下逐级重建 `logicalPath` 的父目录链，供回滚 restore 写盘前确保父目录在位——
     * 被删文件复活时其父目录可能已被一并删除。mkdir 本身不幂等（已存在就报错），
     * 「这一级已经在了」由这里认：VFS_ALREADY_EXISTS 是在位，继续下一级；其余错误原样交还
     * （同名文件占着目录位会报 VFS_NOT_A_DIRECTORY）。只应在事务内实例上调用：经所在容器
     * 取事务内的 vfsManager（绑定事务连接），mkdir / read 用同一方法。
     */
    async ensure(logicalPath: string): Promise<Result<void, EnsureDirectoryChainError>> {
        const normalized = Path.normalize(logicalPath);
        if (!normalized.ok) {
            return Result.err(normalized.error);
        }
        const dirs: string[] = [];
        let current = Path.dirname(normalized.value);
        while (current.ok && current.value !== "/") {
            dirs.unshift(current.value);
            current = Path.dirname(current.value);
        }
        if (!current.ok) {
            return Result.err(current.error);
        }
        const vfs = this.container.get("vfsManager");
        for (const dir of dirs) {
            const made = await vfs.mkdir(dir);
            if (!made.ok && made.error.key !== "VFS_ALREADY_EXISTS") {
                return Result.err(made.error);
            }
        }
        return Result.ok(undefined);
    }
}
