import type {
    ChatProject,
    ProjectService,
    SessionService,
} from '@novel-master/core/chat';
import {Result, type AppError} from '@novel-master/core/errors';
import type {AppUiPreferences} from '@/storage/app-ui-prefs';
import {SessionViewCache} from '@/services/chat-session-view-cache';
import {ChatTranscriptScrollCache} from '@/services/chat-transcript-scroll-cache';
import {
    ProjectIconManager,
    type ProjectIconSetResult,
} from '@/lib/manager/project-icon.manager';
import {ProjectLifecycleManager} from '@/lib/manager/project-lifecycle.manager';
import {ProjectIconRepository} from '@/lib/repository/project-icon.repository';
import {createProjectRepository} from '@/lib/repository/project.repository';
import type {
    ProjectCopyOutcome,
    ProjectDeleteVerdict,
    ProjectEvictContext,
    ProjectIconChoice,
} from '../types';

export type ProjectsServiceDeps = {
    projects: ProjectService;
    sessions: Pick<SessionService, 'listByProject' | 'listByParentSession'>;
    /** 会话流管理的遗忘口；由宿主注入，service 不自己取 runtime。 */
    forgetSession: ProjectEvictContext['forgetSession'];
    /** 外观偏好 KKV 口（Material 图标名存这里）；未就绪时图片图标仍可用。 */
    appUi: AppUiPreferences | undefined;
};

export interface ProjectsService {
    list(): Promise<ChatProject[]>;
    create(name: string): Promise<Result<ChatProject, AppError>>;
    rename(id: string, name: string): Promise<Result<ChatProject, AppError>>;
    deleteMany(ids: readonly string[]): Promise<ProjectDeleteVerdict>;
    copy(id: string): Promise<Result<ProjectCopyOutcome, AppError>>;
    copyingProjectIds(): ReadonlySet<string>;
    /** 一次返回全部项目的图标描述；没有图标或读取失败的项目不出现。 */
    iconChoices(projectIds: readonly string[]): Promise<Record<string, ProjectIconChoice>>;
    /** 选 Material 图标：清图片、写 KKV。 */
    setIconMaterial(projectId: string, name: string): Promise<Result<void, unknown>>;
    /** 选自定义图片：选图 → 裁剪 → 落盘、清 Material 键。 */
    setIconImage(projectId: string): Promise<Result<ProjectIconSetResult, unknown>>;
    /** 移除图标：图片与 Material 键都清，回到自动 emoji。 */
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
            ProjectLifecycleManager.deleteFlow(repo, evictCtx, deps.appUi, ids),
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
        // nm-style: keep-public — 图标描述读取是仓储能力（choiceOf 循环 + 读取失败吞并），
        // service 是它唯一的出口；内联会让 hooks 层直接依赖 ProjectIconRepository。
        async iconChoices(projectIds) {
            const choices: Record<string, ProjectIconChoice> = {};
            for (const projectId of projectIds) {
                const choice = await ProjectIconRepository.choiceOf(deps.appUi, projectId);
                if (choice.ok && choice.value != null) {
                    choices[projectId] = choice.value;
                }
            }
            return choices;
        },
        // nm-style: keep-public — spec：service 是页面的唯一出口，图标操作只经 manager；
        // 内联会让 hooks 层直接依赖 ProjectIconManager。
        setIconMaterial: (id, name) => ProjectIconManager.setMaterial(deps.appUi, id, name),
        // nm-style: keep-public — 同 setIconMaterial：service 是页面的唯一出口。
        setIconImage: id => ProjectIconManager.setImage(deps.appUi, id),
        // nm-style: keep-public — 同 setIconMaterial：service 是页面的唯一出口。
        removeIcon: id => ProjectIconManager.remove(deps.appUi, id),
    };
}
