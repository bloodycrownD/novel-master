/**
 * 从 session 工作区推送回 project 模板（VFS replace + worktree copyScope）。
 *
 * 与 {@link SessionWorkspaceInit.initialize} 完全镜像的推送方向：
 * session → project 整树覆盖，workplace 目录规则随推送一并覆盖。
 * project 域没有 checkpoint / 版本链外挂（`head_version` 仅记账），
 * 因此推送不清理任何 checkpoint，也无 exclude 语义。
 *
 * @module domain/manager/template/push-session-workspace
 */

import type { TxScope } from "@/internal/infra/tdbc/ports/repository-manager.port.js";
import { SqliteWorkplaceRepository } from "@/internal/domain/repository/workplace/impl/sqlite-workplace.repository.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";

/** session 工作区推送回 project 模板的集合（原对象字面量补成类，对象装配「对象字面量补成类」口径，登记内部行 sessionWorkspacePush；tx 是调用方事务句柄，保持数据形参）。 */
export class SessionWorkspacePush {
    /**
   * 用当前 session 工作区整树覆盖 project 模板（文件 + workplace 规则）。
   */
    async push(tx: TxScope, projectId: string, sessionId: string): Promise<void> {
        const worktree = tx.get(SqliteWorkplaceRepository);
        const fromRoot = VfsRoots.sessionWorkplace(projectId, sessionId);
        const toRoot = VfsRoots.projectWorkplace(projectId);
        // 统一路径模型：同树前缀替换，规则表同树前缀复制。
        const replaced = await tx.get("vfsTreeManager").replace({ from: fromRoot, to: toRoot });
        // nm-throw: keep — 本函数是事务回调，契约返回 void：失败抛出即整个事务回滚。
        if (!replaced.ok) throw replaced.error;
        const ensured = await tx.get("vfsManager").ensureDir(toRoot);
        // nm-throw: keep — 同上：失败抛出即整个事务回滚。
        if (!ensured.ok) throw ensured.error;
        await worktree.copyRules(fromRoot, toRoot);
    }
}
