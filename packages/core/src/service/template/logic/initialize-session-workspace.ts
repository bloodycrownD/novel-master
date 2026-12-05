/**
 * 从 project template 初始化 session 工作区（VFS replace + worktree copyScope）。
 *
 * @module service/template/logic/initialize-session-workspace
 */

import type { TdbcConnection } from "@/infra/tdbc/ports/connection.port.js";
import { SqliteVfsContentStore } from "@/domain/vfs/content-store/impl/sqlite-vfs-content-store.js";
import { ParentDirs } from "@/domain/vfs/logic/ensure-parent-dirs.js";
import { VfsTreeCopy } from "@/domain/vfs/logic/vfs-tree-copy.js";
import { SqliteVfsEntryRepository } from "@/domain/vfs/repositories/impl/sqlite-vfs-entry.repository.js";
import { SqliteVfsRevisionRepository } from "@/domain/vfs/repositories/impl/sqlite-vfs-revision.repository.js";
import { SqliteWorkplaceRepository } from "@/domain/workplace/repositories/impl/sqlite-workplace.repository.js";
import { SessionFsServiceFactory } from "@/service/session-fs/create-session-fs-service.js";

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
            await SessionFsServiceFactory.deleteData(tx, projectId, sessionId);
        }
        const vfs = new SqliteVfsEntryRepository(tx);
        const revisions = new SqliteVfsRevisionRepository(tx);
        const worktree = new SqliteWorkplaceRepository(tx);
        const fromRoot = `/projects/${projectId}/workplace`;
        const toRoot = `/projects/${projectId}/sessions/${sessionId}/workplace`;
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
