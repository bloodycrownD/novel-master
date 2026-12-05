import type {
    ChatProject,
    ProjectService,
    SessionService,
} from '@novel-master/core/chat';
import {Result, type AppError} from '@novel-master/core/errors';
import {SessionViewCache} from '@/lib/service/chat/chat-session-view-cache';
import {ChatTranscriptScrollCache} from '@/lib/service/chat/chat-transcript-scroll-cache';
import {ProjectLifecycleManager} from '@/lib/manager/project-lifecycle.manager';
import {RepositoryFactory} from '@/lib/repository/repository-factory';
import type {
    ProjectCopyOutcome,
    ProjectDeleteVerdict,
    ProjectEvictContext,
} from '@/lib/service/projects/types';

export type ProjectsServiceDeps = {
    projects: ProjectService;
    sessions: Pick<SessionService, 'listByProject' | 'listByParentSession'>;
    /** 会话流管理的遗忘口；由宿主注入，service 不自己取 runtime。 */
    forgetSession: ProjectEvictContext['forgetSession'];
    /** 删除标记成功后安排 maintenance 的 purge-deleted 任务（runtime.conn 上的调度口）。 */
    schedulePurge: () => void;
};

export interface ProjectsService {
    list(): Promise<ChatProject[]>;
    create(name: string): Promise<Result<ChatProject, AppError>>;
    rename(id: string, name: string): Promise<Result<ChatProject, AppError>>;
    deleteMany(ids: readonly string[]): Promise<ProjectDeleteVerdict>;
    copy(id: string): Promise<Result<ProjectCopyOutcome, AppError>>;
    copyingProjectIds(): ReadonlySet<string>;
}

/** 正在复制中的项目 id（进程级单例槽，跨工厂实例共享）；复制是同步事务，未完成前重复触发直接忽略。 */
const copyLocks = {copyingIds: new Set<string>()};

// nm-style: keep-public — spec：service 是页面的唯一出口（接口+工厂形态）；内联会把
// repo / evictCtx 的装配搬进宿主 hook，破坏「页面 → service → manager → repository」分层。
// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
/** 侧边栏的唯一出口：页面与 hooks 只调这里。 */
export function createProjectsService(deps: ProjectsServiceDeps): ProjectsService {
    const repo = RepositoryFactory.project(deps.projects, deps.sessions);
    const evictCtx: ProjectEvictContext = {
        forgetSession: deps.forgetSession,
        clearViewCacheByProject: projectId =>
            SessionViewCache.clearByProject(projectId),
        clearScrollCacheByProject: projectId =>
            ChatTranscriptScrollCache.clearByProject(projectId),
    };
    return {
        list: () => repo.list(),
        create: name => repo.create(name),
        rename: (id, name) => repo.rename(id, name),
        // nm-style: keep-public — repo 与 evictCtx 是本工厂的私有装配：内联进宿主回调等于
        // 让 hook 直接触发 manager 并自建清缓存上下文，绕过 service 分层。
        deleteMany: ids =>
            ProjectLifecycleManager.deleteFlow(repo, deps.schedulePurge, evictCtx, ids),
        async copy(id) {
            if (copyLocks.copyingIds.has(id)) {
                return Result.ok('ignored');
            }
            copyLocks.copyingIds.add(id);
            try {
                const copied = await repo.copy(id);
                if (!copied.ok) {
                    return Result.err(copied.error);
                }
                return Result.ok('copied');
            } finally {
                copyLocks.copyingIds.delete(id);
            }
        },
        copyingProjectIds: () => copyLocks.copyingIds,
    };
}
