import type {ChatProject} from '@novel-master/core/model/chat';
import type {ProjectService} from '@novel-master/core/service/project';
import type {AppError, Result} from '@novel-master/core/common';
import {CoreServices} from '@novel-master/core/registry';
import type {ProjectPort} from '../port/project.port';

// nm-style: keep-public — ProjectPort 端口适配器：把 core ProjectService 组装成 mobile 端口形态，经登记表 projectRepository 行供给消费方（调用方不 import impl 是仓储分层的目的）。
/** core 项目服务的唯一触点；依赖经取值属性现取，不持整个 runtime。 */
export class ProjectRepository implements ProjectPort {
    /** core 项目服务（核心行 projects）：调用时才查核心登记表，不攥本代实例。 */
    private get ProjectCoreService(): ProjectService {
        return CoreServices.get('projects');
    }

    list(): Promise<ChatProject[]> { return this.ProjectCoreService.list(); }
    getById(id: string): Promise<Result<ChatProject, AppError>> { return this.ProjectCoreService.getById(id); }
    create(name: string): Promise<Result<ChatProject, AppError>> { return this.ProjectCoreService.create(name); }
    rename(id: string, name: string): Promise<Result<ChatProject, AppError>> { return this.ProjectCoreService.rename(id, name); }
    /** 只做标记，不清理数据；项目下有会话正在生成 → `PROJECT_BUSY`。 */
    deleteByIds(ids: readonly string[]): Promise<Result<void, AppError>> { return this.ProjectCoreService.deleteByIds(ids); }
    copy(id: string): Promise<Result<ChatProject, AppError>> { return this.ProjectCoreService.copy(id); }
}
