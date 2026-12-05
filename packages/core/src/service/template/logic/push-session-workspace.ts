/**
 * 从 session 工作区推送回 project 模板（VFS replace + worktree copyScope）。
 *
 * 与 {@link SessionWorkspaceInit.initialize} 完全镜像的推送方向：
 * session → project 整树覆盖，workplace 目录规则随推送一并覆盖。
 * project 域没有 checkpoint / 版本链外挂（`head_version` 仅记账），
 * 因此推送不清理任何 checkpoint，也无 exclude 语义。
 *
 * @module service/template/logic/push-session-workspace
 */

import type { TdbcConnection } from "@/infra/tdbc/ports/connection.port.js";
import { SqliteVfsContentStore } from "@/domain/vfs/content-store/impl/sqlite-vfs-content-store.js";
import { VfsTreeCopy } from "@/domain/vfs/logic/vfs-tree-copy.js";
import { SqliteVfsEntryRepository } from "@/domain/vfs/repositories/impl/sqlite-vfs-entry.repository.js";
import { SqliteVfsRevisionRepository } from "@/domain/vfs/repositories/impl/sqlite-vfs-revision.repository.js";
import { SqliteWorkplaceRepository } from "@/domain/workplace/repositories/impl/sqlite-workplace.repository.js";

/** session 工作区推送回 project 模板的集合。 */
export const SessionWorkspacePush = {
    /**
   * 用当前 session 工作区整树覆盖 project 模板（文件 + workplace 规则）。
   */
    async push(tx: TdbcConnection, projectId: string, sessionId: string): Promise<void> {
        const vfs = new SqliteVfsEntryRepository(tx);
        const revisions = new SqliteVfsRevisionRepository(tx);
        const worktree = new SqliteWorkplaceRepository(tx);
        const fromRoot = `/projects/${projectId}/sessions/${sessionId}/workplace`;
        const toRoot = `/projects/${projectId}/workplace`;
        // 统一路径模型：同树前缀替换（变更点 16），规则表同树前缀复制（变更点 35）。
        await VfsTreeCopy.replaceSubtree({ repo: vfs, from: { pathPrefix: fromRoot }, to: { pathPrefix: toRoot },
            revisions,
            contentStore: new SqliteVfsContentStore(tx),
        });
        await worktree.copyRules(fromRoot, toRoot);
    },
} as const;
