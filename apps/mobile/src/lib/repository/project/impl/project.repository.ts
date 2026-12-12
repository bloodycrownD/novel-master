import type {ChatProject, ChatSession} from '@novel-master/core/model/chat';
import type {ProjectService, SessionService} from '@novel-master/core/service/chat';
import type {AppError, Result} from '@novel-master/core/common';
import {CoreServices} from '@novel-master/core/registry';
import type {ProjectPort} from '../port/project.port';

type SessionReader = Pick<
    SessionService,
    'listByProject' | 'listByParentSession'
>;

// nm-style: keep-public — ProjectPort 端口适配器：把 core ProjectService/SessionService 组装成 mobile 端口形态，经登记表 projectRepo 行供给消费方（调用方不 import impl 是仓储分层的目的）。
/** core 项目 / 会话服务的唯一触点；依赖经取值属性现取，不持整个 runtime。 */
export class ProjectRepository implements ProjectPort {
    /** core 项目服务（核心行 projects）：调用时才查核心登记表，不攥本代实例。 */
    private get projects(): ProjectService {
        return CoreServices.get('projects');
    }

    /** core 会话服务（核心行 sessions）：只取列表两个读口。 */
    private get sessions(): SessionReader {
        return CoreServices.get('sessions');
    }

    list(): Promise<ChatProject[]> { return this.projects.list(); }
    get(id: string): Promise<Result<ChatProject, AppError>> { return this.projects.get(id); }
    create(name: string): Promise<Result<ChatProject, AppError>> { return this.projects.create(name); }
    rename(id: string, name: string): Promise<Result<ChatProject, AppError>> { return this.projects.rename(id, name); }
    /** 只做标记，不清理数据；项目下有会话正在生成 → `PROJECT_BUSY`。 */
    markDeleted(ids: readonly string[]): Promise<Result<void, AppError>> { return this.projects.delete(ids); }
    copy(id: string): Promise<Result<ChatProject, AppError>> { return this.projects.copy(id); }
    /** 只含顶层会话；子会话用 listChildSessions 展开。 */
    listSessions(projectId: string): Promise<Result<ChatSession[], AppError>> { return this.sessions.listByProject(projectId); }
    listChildSessions(parentSessionId: string): Promise<Result<ChatSession[], AppError>> { return this.sessions.listByParentSession(parentSessionId); }
}
