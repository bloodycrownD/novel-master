/**
 * 从 project template 初始化 session 工作区（VFS 子树重置 + worktree copyScope）。
 *
 * @module domain/manager/template/initialize-session-workspace
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { Path } from "@/api/common/path.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

interface InitializeSessionWorkspaceOptions {
    /** pull 时清空 message checkpoint；create 时不清。 */
    readonly clearCheckpoints: boolean;
}

/** session 工作区初始化集合（pull 时从 project template 重置 VFS/worktree；登记内部行 sessionWorkspaceInit，事务内实例直接执行、事务外实例经 transactional 开事务后执行方法体）。 */
export class SessionWorkspaceInit extends BaseManager {
    protected readonly row = "sessionWorkspaceInit";

    /**
   * 将会话 VFS/worktree 重置为当前 project template 快照。
   */
    async initialize(projectId: string, sessionId: string, options: InitializeSessionWorkspaceOptions): Promise<Result<void, AppError>> {
        return this.transactional(async (self) => {
            if (options.clearCheckpoints) {
                // 删除会话 checkpoint 锚点行 + 按会话路径前缀删 revision 行（统一清理体的
                // 等价直造——工厂 bind 直通，零额外逻辑）：
                // 锚点行删除后被释放的版本随会话子树**整体删除**（范围含根自身、上界按后继公式；
                // 整体删除
                // 不走保留上限，blob 回收由 vfs_revision 触发器在删行时接管），entry 行由
                // 下方删除目标子树时同前缀删除。
                const checkpointsDeleted = await self.container.get("messageCheckpointRepository").deleteCheckpointsForSession(sessionId);
                if (!checkpointsDeleted.ok) {
                    return Result.err(checkpointsDeleted.error);
                }
                const sessionRoot = VfsRoots.sessionRoot(projectId, sessionId);
                const revisionsDeleted = await self.container.get("vfsRevisionRepository").deleteUnderPrefix(sessionRoot, Path.subtreeRangeEnd(sessionRoot));
                if (!revisionsDeleted.ok) {
                    return Result.err(revisionsDeleted.error);
                }
            }
            const fromRoot = VfsRoots.projectWorkplace(projectId);
            const toRoot = VfsRoots.sessionWorkplace(projectId, sessionId);
            // 统一路径模型：先删目标子树再整树拷贝，规则表同树前缀复制（同构目录两侧行路径形状一致）。
            const removed = await self.container.get("vfsEntryRepository").deleteRecursiveIfAny(Path.stripTrailingSlash(toRoot));
            if (!removed.ok) {
                return Result.err(removed.error);
            }
            const treeCopied = await self.container.get("vfsTreeManager").copy({ from: fromRoot, to: toRoot });
            if (!treeCopied.ok) {
                return Result.err(treeCopied.error);
            }
            // 目录行建树：删目标前缀会抹掉 to 前缀行（含子树根自身）、整树拷贝的目录段跳过源根自身——项目
            // workplace / 会话根 / 会话 workplace 的行在替换之后补齐（ensureDir 含父链：
            // /projects/{pid} 与 sessions 层随链建出；已有行跳过，pull 重入幂等）。
            // 不补则新装库建项目/会话后文件面板逐级导航 NOT_FOUND（spec §3.1 各级真实目录行）。
            for (const root of [fromRoot, toRoot]) {
                const ensured = await self.container.get("vfsManager").ensureDir(root);
                if (!ensured.ok) {
                    return Result.err(ensured.error);
                }
            }
            const copied = await self.container.get("workplaceRepository").copyRules(fromRoot, toRoot);
            if (!copied.ok) {
                return Result.err(copied.error);
            }
            return Result.ok(undefined);
        });
    }
}
