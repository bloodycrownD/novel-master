/**
 * 从 project template 初始化 session 工作区（VFS replace + worktree copyScope）。
 *
 * @module domain/manager/template/initialize-session-workspace
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { SqliteVfsContentStore } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-content-store.repository.js";
import { ParentDirs } from "@/internal/domain/manager/vfs/ensure-parent-dirs.manager.js";
import { VfsTreeCopy } from "@/internal/domain/manager/vfs/vfs-tree-copy.manager.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { SqliteVfsRevisionRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-revision.repository.js";
import { SqliteWorkplaceRepository } from "@/internal/domain/repo/workplace/impl/sqlite-workplace.repository.js";
import { SqliteMessageCheckpointRepository } from "@/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import { Path } from "@/api/common/path.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";

interface InitializeSessionWorkspaceOptions {
    /** pull 时清空 message checkpoint；create 时不清。 */
    readonly clearCheckpoints: boolean;
}

/** session 工作区初始化集合（pull 时从 project template 重置 VFS/worktree）。 */
export const SessionWorkspaceInit = {
    /**
   * 将会话 VFS/worktree 重置为当前 project template 快照。
   */
    async initialize(tx: TdbcConnection, projectId: string, sessionId: string, options: InitializeSessionWorkspaceOptions): Promise<void> {
        if (options.clearCheckpoints) {
            // 删除会话 checkpoint 锚点行 + 按会话路径前缀删 revision 行（变更点 34 的清理体，
            // 原 SessionFsServiceFactory.deleteData 的等价直造——工厂 bind 直通，零额外逻辑）：
            // 统一路径重做后的口径：ref_count 手工账本与 sweep 挂点已退役，锚点行删除后
            // 被释放的版本随会话子树**整体删除**（范围含根自身、上界按后继公式；整体删除
            // 不走保留上限，blob 回收由 vfs_revision 触发器在删行时接管），entry 行由
            // 下方 VfsTreeCopy.replaceSubtree 的 deletePrefix 同前缀删除。
            await new SqliteMessageCheckpointRepository(tx).deleteCheckpointsForSession(sessionId);
            const sessionRoot = VfsRoots.sessionRoot(projectId, sessionId);
            await new SqliteVfsRevisionRepository(tx).deleteUnderPrefix(sessionRoot, Path.subtreeRangeEnd(sessionRoot));
        }
        const vfs = new SqliteVfsEntryRepository(tx);
        const revisions = new SqliteVfsRevisionRepository(tx);
        const worktree = new SqliteWorkplaceRepository(tx);
        const fromRoot = VfsRoots.projectWorkplace(projectId);
        const toRoot = VfsRoots.sessionWorkplace(projectId, sessionId);
        // 统一路径模型：同树前缀替换（变更点 16），规则表同树前缀复制（变更点 35，
        // 同构目录两侧行路径形状一致）。
        await VfsTreeCopy.replaceSubtree({ repo: vfs, from: { pathPrefix: fromRoot }, to: { pathPrefix: toRoot },
            revisions,
            contentStore: new SqliteVfsContentStore(tx),
        });
        // 目录行建树（Step 5 修复二轮登记的存量收口）：replaceSubtree 的 deletePrefix
        // 会抹掉 to 前缀行（含子树根自身）、copyTree 的目录段跳过源根自身——项目
        // workplace / 会话根 / 会话 workplace 的行在替换之后补齐（ensureDir 含父链：
        // /projects/{pid} 与 sessions 层随链建出；已有行跳过，pull 重入幂等）。
        // 不补则新装库建项目/会话后文件面板逐级导航 NOT_FOUND（spec §3.1 各级真实目录行）。
        for (const root of [fromRoot, toRoot]) {
            const ensured = await ParentDirs.ensureDir(vfs, root);
            // nm-throw: keep — 本函数是事务回调（session.service 事务内调用），契约
            // 返回 void：失败抛出即整个事务回滚（与 replaceSubtree 同款边界形态），
            // Result 无消费通道。
            if (!ensured.ok) throw ensured.error;
        }
        await worktree.copyRules(fromRoot, toRoot);
    },
} as const;
