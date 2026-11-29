import type {
    ChatProject,
    ProjectService,
    SessionService,
} from '@novel-master/core/chat';
import {Result, type AppError} from '@novel-master/core/errors';
import {SessionViewCache} from '@/services/chat-session-view-cache';
import {ChatTranscriptScrollCache} from '@/services/chat-transcript-scroll-cache';
import {
    ProjectIconManager,
    type ProjectIconSetResult,
} from '../manager/project-icon.manager';
import {ProjectLifecycleManager} from '../manager/project-lifecycle.manager';
import {ProjectIconRepository} from '../repository/project-icon.repository';
import {createProjectRepository} from '../repository/project.repository';
import type {
    ProjectCopyOutcome,
    ProjectDeleteVerdict,
    ProjectEvictContext,
} from '../types';

export type ProjectsServiceDeps = {
    projects: ProjectService;
    sessions: Pick<SessionService, 'listByProject' | 'listByParentSession'>;
    /** 会话流管理的遗忘口；由宿主注入，service 不自己取 runtime。 */
    forgetSession: ProjectEvictContext['forgetSession'];
};

export interface ProjectsService {
    list(): Promise<ChatProject[]>;
    create(name: string): Promise<Result<ChatProject, AppError>>;
    rename(id: string, name: string): Promise<Result<ChatProject, AppError>>;
    deleteMany(ids: readonly string[]): Promise<ProjectDeleteVerdict>;
    copy(id: string): Promise<Result<ProjectCopyOutcome, AppError>>;
    copyingProjectIds(): ReadonlySet<string>;
    /** 有自定义图标的项目 → 带版本后缀的图标引用；没有图标或读取失败的 project 不出现。 */
    iconUris(projectIds: readonly string[]): Promise<Record<string, string>>;
    setIcon(projectId: string): Promise<Result<ProjectIconSetResult, unknown>>;
    removeIcon(projectId: string): Promise<Result<void, unknown>>;
}

/** 正在复制中的项目 id；复制是同步事务，未完成前重复触发直接忽略。 */
const copyingIds = new Set<string>();

// nm-style: keep-public — spec：service 是页面的唯一出口（接口+工厂形态）；内联会把
// repo / evictCtx 的装配搬进宿主 hook，破坏「页面 → service → manager → repository」分层。
// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
/** 侧边栏的唯一出口：页面与 hooks 只调这里。 */
export function createProjectsService(deps: ProjectsServiceDeps): ProjectsService {
    const repo = createProjectRepository(deps.projects, deps.sessions);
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
            ProjectLifecycleManager.deleteFlow(repo, evictCtx, ids),
        async copy(id) {
            if (copyingIds.has(id)) {
                return Result.ok('ignored');
            }
            copyingIds.add(id);
            try {
                const copied = await repo.copy(id);
                if (!copied.ok) {
                    return Result.err(copied.error);
                }
                return Result.ok('copied');
            } finally {
                copyingIds.delete(id);
            }
        },
        copyingProjectIds: () => copyingIds,
        // nm-style: keep-public — 图标引用读取是仓储能力（uriOf 循环 + 读取失败吞并），
        // service 是它唯一的出口；内联会让 hooks 层直接依赖 ProjectIconRepository。
        async iconUris(projectIds) {
            const uris: Record<string, string> = {};
            for (const projectId of projectIds) {
                const uri = await ProjectIconRepository.uriOf(projectId);
                if (uri.ok && uri.value != null) {
                    uris[projectId] = uri.value;
                }
            }
            return uris;
        },
        setIcon: id => ProjectIconManager.set(id),
        removeIcon: id => ProjectIconManager.remove(id),
    };
}
