/**
 * 项目域服务实现：侧边栏的唯一出口——页面与 hooks 只调这里。端口面见
 * `../port/projects.port.ts`。
 */
import {Result, type AppError} from '@novel-master/core/common';
import {SessionViewCache} from '@/lib/logic/chat/chat-session-view-cache';
import {ChatTranscriptScrollCache} from '@/lib/logic/chat/chat-transcript-scroll-cache';
import {ProjectLifecycleManager} from '@/lib/manager/project-lifecycle.manager';
import type {ProjectCopyOutcome, ProjectEvictContext} from '@/lib/model/projects/project-ops';
import type {ProjectsServiceDeps, ProjectsService as ProjectsPort} from '../port/projects.port';

/** 正在复制中的项目 id（进程级单例槽，跨实例共享）；复制是同步事务，未完成前重复触发直接忽略。 */
const copyLocks = {copyingIds: new Set<string>()};

// nm-style: keep-public — spec：service 是页面的唯一出口；内联会把
// repo / evictCtx 的装配搬进宿主 hook，破坏「页面 → service → manager → repository」分层。
/** 侧边栏的唯一出口：页面与 hooks 只调这里。 */
export class ProjectsService implements ProjectsPort {
    private readonly evictCtx: ProjectEvictContext;

    constructor(private readonly deps: ProjectsServiceDeps) {
        this.evictCtx = {
            forgetSession: deps.forgetSession,
            clearViewCacheByProject: projectId =>
                SessionViewCache.clearByProject(projectId),
            clearScrollCacheByProject: projectId =>
                ChatTranscriptScrollCache.clearByProject(projectId),
        };
    }

    list() { return this.deps.projectRepo.list(); }
    get(id: string) { return this.deps.projects.get(id); }
    create(name: string) { return this.deps.projectRepo.create(name); }
    rename(id: string, name: string) { return this.deps.projectRepo.rename(id, name); }

    // nm-style: keep-public — evictCtx 是本服务的私有装配：内联进宿主回调等于
    // 让 hook 直接触发 manager 并自建清缓存上下文，绕过 service 分层。
    deleteMany(ids: readonly string[]) {
        return ProjectLifecycleManager.deleteFlow(this.deps.projectRepo, this.evictCtx, ids);
    }

    async copy(id: string): Promise<Result<ProjectCopyOutcome, AppError>> {
        if (copyLocks.copyingIds.has(id)) {
            return Result.ok('ignored');
        }
        copyLocks.copyingIds.add(id);
        try {
            const copied = await this.deps.projectRepo.copy(id);
            if (!copied.ok) {
                return Result.err(copied.error);
            }
            return Result.ok('copied');
        } finally {
            copyLocks.copyingIds.delete(id);
        }
    }

    copyingProjectIds() { return copyLocks.copyingIds; }
}
