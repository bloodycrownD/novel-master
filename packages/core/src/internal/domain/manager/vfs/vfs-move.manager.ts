/**
 * VFS 路径移动编排管理器（原 component/vfs/vfs-move 的 move 异步壳）。
 *
 * 组件层拆纯后，读、列表、改名这些异步步骤住本管理器：先 await 取数，把结果
 * 交给 component/vfs/vfs-move 的纯判定，再按判定的决定写。消费方两条通道——
 * fs 工具的 mv 分支（fs-command.manager）与 workplace 改名编排
 * （workplace-rule-ops.manager），管理器之间允许有限的互相调用，经内部行
 * vfsMove 取。
 *
 * 构造零参；vfs 是方法参数——消费方传入各自的树服务实例，过滤包装等
 * VfsPort 实现照常工作。
 *
 * @module domain/manager/vfs/vfs-move
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { Path } from "@/api/common/path.js";
import { VfsMove } from "@/internal/domain/component/vfs/vfs-move.js";
import type { VfsPort } from "@/internal/domain/manager/vfs/vfs.manager.js";

export class VfsMoveManager {
    /**
   * Move or rename a file or directory tree.
   *
   * @remarks
   * File vs directory: successful `read(from)` → file move; `read` IS_DIRECTORY →
   * directory move (directory row exists, empty dirs included); `read` NOT_FOUND →
   * recursive `list` with entries (directory row absent but children exist) →
   * directory move; else NOT_FOUND.
   */
    async movePath(vfs: VfsPort, from: string, to: string): Promise<Result<void, AppError>> {
        const normalizedFrom = Path.stripTrailingSlash(from);
        const normalizedTo = Path.stripTrailingSlash(to);
        // WHY: fail before write/delete so a rename conflict cannot overwrite the target.
        if (normalizedFrom !== normalizedTo) {
            const checked = VfsMove.checkTarget(await vfs.read(to), to);
            if (!checked.ok) return Result.err(checked.error);
            const listed = VfsMove.checkTargetList(await vfs.list(normalizedTo, { recursive: false }), to);
            if (!listed.ok) return Result.err(listed.error);
        }
        const source = VfsMove.classifySource(await vfs.read(from));
        if (!source.ok) return Result.err(source.error);
        if (source.value === "file") {
            // entry_id 化后走 rename 原语（单事务 UPDATE entry.path），不写 revision/checkpoint。
            const renamed = await vfs.renamePath(from, to);
            if (!renamed.ok) return Result.err(renamed.error);
            return Result.ok(undefined);
        }
        if (source.value === "directoryRow") {
            // 空目录（有 directory 行、零子项）同样允许 rename：renamePrefixInScope 的
            // SQL 本就允许「仅前缀根自身存在」（见其「允许空目录」注释）。
            const renamed = await vfs.renamePrefix(from, to);
            if (!renamed.ok) return Result.err(renamed.error);
            return Result.ok(undefined);
        }
        // read 报 NOT_FOUND：只剩「无 directory 行但有子项」一种目录形态，靠 list 兜底。
        const entries = VfsMove.entriesVerdict(await vfs.list(Path.stripTrailingSlash(from), { recursive: true }), from);
        if (!entries.ok) return Result.err(entries.error);
        const renamed = await vfs.renamePrefix(from, to);
        if (!renamed.ok) return Result.err(renamed.error);
        return Result.ok(undefined);
    }
}
