/**
 * 项目域服务端口：侧边栏的唯一出口——页面与 hooks 只调这里。描述项目清单读写、
 * 批量删除裁决与复制的进程级锁。实现住 `impl/projects.service.ts`。
 */
import type {ChatProject} from '@novel-master/core/model/chat';
import type {ProjectService} from '@novel-master/core/service/chat';
import type {Result, AppError} from '@novel-master/core/common';
import type {ProjectPort} from '@/lib/repository/project/port/project.port';
import type {ProjectCopyOutcome, ProjectDeleteVerdict, ProjectEvictContext} from '@/lib/model/projects/project-ops';

export type ProjectsServiceDeps = {
    /** 项目仓储（登记行 projectRepo）；工厂直用，不再经 RepositoryFactory 私有装配。 */
    projectRepo: ProjectPort;
    /** core 项目服务：get 薄委托（useChatTabScope 的项目元读取落这里，spec §7.2）。 */
    projects: ProjectService;
    /** 会话流管理的遗忘口；由宿主注入，service 不自己取 runtime。 */
    forgetSession: ProjectEvictContext['forgetSession'];
};

export interface ProjectsService {
    list(): Promise<ChatProject[]>;
    /** 单项目元数据读取（core projects.get 的薄委托）。 */
    get(id: string): Promise<Result<ChatProject, AppError>>;
    create(name: string): Promise<Result<ChatProject, AppError>>;
    rename(id: string, name: string): Promise<Result<ChatProject, AppError>>;
    deleteMany(ids: readonly string[]): Promise<ProjectDeleteVerdict>;
    copy(id: string): Promise<Result<ProjectCopyOutcome, AppError>>;
    copyingProjectIds(): ReadonlySet<string>;
}
