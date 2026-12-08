/**
 * 项目域服务端口：侧边栏的唯一出口——页面与 hooks 只调这里。描述项目清单读写、
 * 批量删除裁决与复制的进程级锁。实现住 `impl/projects.service.ts`。
 */
import type {ChatProject} from '@novel-master/core/model/chat';
import type {ProjectService, SessionService} from '@novel-master/core/service/chat';
import type {Result, AppError} from '@novel-master/core/common';
import type {ProjectCopyOutcome, ProjectDeleteVerdict, ProjectEvictContext} from '@/lib/model/projects/project-ops';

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
}
