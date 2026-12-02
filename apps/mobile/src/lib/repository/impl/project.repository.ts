import type {
    ChatProject,
    ChatSession,
    ProjectService,
    SessionService,
} from '@novel-master/core/chat';
import type {AppError, Result} from '@novel-master/core/errors';
import type {ProjectPort} from '../port/project.port';

type SessionReader = Pick<
    SessionService,
    'listByProject' | 'listByParentSession'
>;

// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
/** core 项目 / 会话服务的唯一触点；只收它封装的两个服务对象，不持整个 runtime。 */
export function createProjectRepository(projects: ProjectService, sessions: SessionReader): ProjectPort {
    return {
        list: (): Promise<ChatProject[]> => projects.list(),
        get: (id: string): Promise<Result<ChatProject, AppError>> => projects.get(id),
        create: (name: string): Promise<Result<ChatProject, AppError>> => projects.create(name),
        rename: (id: string, name: string): Promise<Result<ChatProject, AppError>> => projects.rename(id, name),
        /** 只做标记，不清理数据；项目下有会话正在生成 → `PROJECT_BUSY`。 */
        markDeleted: (ids: readonly string[]): Promise<Result<void, AppError>> => projects.delete(ids),
        purgeDeleted: (): Promise<Result<number, AppError>> => projects.purgeDeleted(),
        copy: (id: string): Promise<Result<ChatProject, AppError>> => projects.copy(id),
        /** 只含顶层会话；子会话用 listChildSessions 展开。 */
        listSessions: (projectId: string): Promise<Result<ChatSession[], AppError>> => sessions.listByProject(projectId),
        listChildSessions: (parentSessionId: string): Promise<Result<ChatSession[], AppError>> => sessions.listByParentSession(parentSessionId),
    };
}

export type ProjectRepository = ProjectPort;
