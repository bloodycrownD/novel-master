import type {ChatProject, ChatSession} from '@novel-master/core/model/chat';
import type {ProjectService, SessionService} from '@novel-master/core/service/chat';
import type {AppError, Result} from '@novel-master/core/common';
import type {ProjectPort} from '../port/project.port';

type SessionReader = Pick<
    SessionService,
    'listByProject' | 'listByParentSession'
>;

// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
// nm-style: keep-public — ProjectPort 端口适配器工厂：把 core ProjectService/SessionService 组装成 mobile 端口形态，经登记表 projectRepo 行供给消费方（调用方不 import impl 是仓储分层的目的）。
/** core 项目 / 会话服务的唯一触点；只收它封装的两个服务对象，不持整个 runtime。 */
export function createProjectRepository(deps: {projects: ProjectService; sessions: SessionReader}): ProjectPort {
    return {
        list: (): Promise<ChatProject[]> => deps.projects.list(),
        get: (id: string): Promise<Result<ChatProject, AppError>> => deps.projects.get(id),
        create: (name: string): Promise<Result<ChatProject, AppError>> => deps.projects.create(name),
        rename: (id: string, name: string): Promise<Result<ChatProject, AppError>> => deps.projects.rename(id, name),
        /** 只做标记，不清理数据；项目下有会话正在生成 → `PROJECT_BUSY`。 */
        markDeleted: (ids: readonly string[]): Promise<Result<void, AppError>> => deps.projects.delete(ids),
        copy: (id: string): Promise<Result<ChatProject, AppError>> => deps.projects.copy(id),
        /** 只含顶层会话；子会话用 listChildSessions 展开。 */
        listSessions: (projectId: string): Promise<Result<ChatSession[], AppError>> => deps.sessions.listByProject(projectId),
        listChildSessions: (parentSessionId: string): Promise<Result<ChatSession[], AppError>> => deps.sessions.listByParentSession(parentSessionId),
    };
}

export type ProjectRepository = ProjectPort;
