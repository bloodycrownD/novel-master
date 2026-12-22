/**
 * 项目模板管理器：模板是项目 workplace 那棵树（文件 + workplace 规则）。拉取把模板整树覆盖到会话
 * 工作区，推送把会话工作区整树覆盖回模板。两步都是「先删目标子树再整树拷贝」的替换（规则条目随
 * 整树前缀复制），同一个事务里做完。
 *
 * @module domain/manager/template/template.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Path } from "@/api/common/util/path.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { SessionPromptCaches } from "@/internal/domain/manager/chat/clear-session-prompt-caches.manager.js";

export class TemplateManager extends BaseManager {
    protected readonly row = "templateManager";

    /** 目录行（仓储行）；删目标子树。 */
    private get vfsEntryRepository() { return this.container.get("vfsEntryRepository"); }

    /** 版本行（仓储行）；拉取时清会话路径前缀的 revision。 */
    private get vfsRevisionRepository() { return this.container.get("vfsRevisionRepository"); }

    /** 消息 checkpoint 锚点行（仓储行）；拉取时清会话 checkpoint。 */
    private get messageCheckpointRepository() { return this.container.get("messageCheckpointRepository"); }

    /** 目录行管理器；替换后补齐父目录行。 */
    private get vfsManager() { return this.container.get("vfsManager"); }

    /** 整树拷贝管理器；两个方向都走它。 */
    private get vfsTreeManager() { return this.container.get("vfsTreeManager"); }

    /** 先删目标子树、再把来源整树拷过去，最后补齐两边父目录行（含目标自身那一行）。 */
    private async replaceTree(fromRoot: string, toRoot: string): Promise<Result<void, AppError>> {
        const removed = await this.vfsEntryRepository.deleteByParams({ pathPrefix: Path.stripTrailingSlash(toRoot) });
        if (!removed.ok) {
            return Result.err(removed.error);
        }
        const treeCopied = await this.vfsTreeManager.copy({ from: fromRoot, to: toRoot });
        if (!treeCopied.ok) {
            return Result.err(treeCopied.error);
        }
        for (const root of [fromRoot, toRoot]) {
            const ensured = await this.vfsManager.ensureDir(root);
            if (!ensured.ok) {
                return Result.err(ensured.error);
            }
        }
        return Result.ok(undefined);
    }

    /**
     * 拉取：把项目模板整树覆盖到会话工作区。`clearCheckpoints` 为真时（用户主动拉取）先清空会话
     * 的 checkpoint 锚点行和按会话路径前缀的 revision 行；新建会话的初始化为假。
     * 锚点行删除后被重放的版本随会话子树整体删除，不走保留上限，blob 回收由 vfs_revision 触发器
     * 在删行时接受。
     */
    async pull(projectId: string, sessionId: string, options: { readonly clearCheckpoints: boolean }): Promise<Result<void, AppError>> {
        const pulled = await this.transactional(async (self) => {
            if (options.clearCheckpoints) {
                const checkpointsDeleted = await self.messageCheckpointRepository.deleteCheckpointsForSession(sessionId);
                if (!checkpointsDeleted.ok) {
                    return Result.err(checkpointsDeleted.error);
                }
                const sessionRoot = VfsRoots.sessionRoot(projectId, sessionId);
                const revisionsDeleted = await self.vfsRevisionRepository.deleteByParams({ rootPath: sessionRoot, rangeEnd: Path.subtreeRangeEnd(sessionRoot) });
                if (!revisionsDeleted.ok) {
                    return Result.err(revisionsDeleted.error);
                }
            }
            return self.replaceTree(VfsRoots.projectWorkplace(projectId), VfsRoots.sessionWorkplace(projectId, sessionId));
        });
        if (pulled.ok && options.clearCheckpoints) {
            // 拉取是会话 scope 的整树覆盖（文件正文 / 路径树 / 规则全变），必须对齐 prompt 缓存：清
            // file_cache 两域并失效 prompt token cache。不清的话 file_cache 读口命中即无条件返回、不
            // 校验 mtime，智能体的 <workplace> 前缀会继续注入已被替换掉的旧正文。
            await SessionPromptCaches.clear(sessionId);
        }
        return pulled;
    }

    /** 推送：把会话工作区整树覆盖回项目模板。会话侧文件树不变，不动会话的 prompt 缓存。 */
    async push(projectId: string, sessionId: string): Promise<Result<void, AppError>> {
        return this.transactional(async (self) => self.replaceTree(VfsRoots.sessionWorkplace(projectId, sessionId), VfsRoots.projectWorkplace(projectId)));
    }
}
