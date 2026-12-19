/**
 * 从 session 工作区推送回 project 模板（VFS 整树覆盖 + worktree copyScope）。
 *
 * 与 {@link SessionWorkspaceInit.initialize} 完全镜像的推送方向：
 * session → project 整树覆盖，条目规则随整树拷贝一并落到新条目。
 * project 域没有 checkpoint / 版本链外挂（`head_version` 仅记账），
 * 因此推送不清理任何 checkpoint，也无 exclude 语义。
 *
 * @module domain/manager/template/push-session-workspace
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Path } from "@/api/common/util/path.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

/** session 工作区推送回 project 模板的集合（登记内部行 sessionWorkspacePush，事务内实例直接执行、事务外实例经 transactional 开事务后执行方法体）。 */
export class SessionWorkspacePush extends BaseManager {
    protected readonly row = "sessionWorkspacePush";

    /**
   * 用当前 session 工作区整树覆盖 project 模板（文件 + workplace 规则）。
   */
    async push(projectId: string, sessionId: string): Promise<Result<void, AppError>> {
        return this.transactional(async (self) => {
            const fromRoot = VfsRoots.sessionWorkplace(projectId, sessionId);
            const toRoot = VfsRoots.projectWorkplace(projectId);
            // 统一路径模型：先删目标子树再整树拷贝，规则表同树前缀复制。
            const removed = await self.container.get("vfsEntryRepository").deleteByParams({ pathPrefix: Path.stripTrailingSlash(toRoot) });
            if (!removed.ok) {
                return Result.err(removed.error);
            }
            const treeCopied = await self.container.get("vfsTreeManager").copy({ from: fromRoot, to: toRoot });
            if (!treeCopied.ok) {
                return Result.err(treeCopied.error);
            }
            const ensured = await self.container.get("vfsManager").ensureDir(toRoot);
            if (!ensured.ok) {
                return Result.err(ensured.error);
            }
            return Result.ok(undefined);
        });
    }
}
