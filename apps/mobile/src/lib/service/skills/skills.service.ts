/**
 * 技能域服务的出口：供技能页面 / 组件做技能读写与技能包（ZIP）导入导出。
 * 页面只经 `Services.get().skills` 取用，不直接碰 runtime。
 */
import {Result, type AppError} from '@novel-master/core/errors';
import type {ProjectService} from '@novel-master/core/chat';
import type {SkillService} from '@novel-master/core/skills';
import type {VfsIoService, VfsScope, VfsService} from '@novel-master/core/vfs';
import {Repositories} from '@/lib/repository/repositories';

export interface SkillsServiceDeps {
    readonly skills: () => SkillService;
    readonly globalMetaVfs: () => VfsService;
    readonly projectMetaVfs: (projectId: string) => VfsService;
    readonly projects: ProjectService;
    readonly vfsIo: VfsIoService;
}

export interface SkillsService {
    /** 惰性工厂：每次调用新建一个 core SkillService（与 `runtime.skills()` 一致）。 */
    readonly service: () => SkillService;
    readonly metaVfs: {readonly global: () => VfsService; readonly project: (projectId: string) => VfsService};
    readonly projects: ProjectService;
    readonly vfsIo: VfsIoService;
    /** 导出 VFS 子树为 ZIP（经系统「另存为」；用户取消返回 'cancelled'）。 */
    exportZip(scope: VfsScope, options?: {directoryPath?: string; fileName?: string}): Promise<Result<'saved' | 'cancelled', AppError>>;
}

// nm-style: keep-public — spec：service 是页面的唯一出口（接口+工厂形态）；ServiceFactory 是唯一调用方，内联会把域装配搬进工厂
// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
export function createSkillsService(deps: SkillsServiceDeps): SkillsService {
    return {
        service: deps.skills,
        metaVfs: {global: deps.globalMetaVfs, project: deps.projectMetaVfs},
        projects: deps.projects,
        vfsIo: deps.vfsIo,
        // nm-style: keep-public — 服务契约成员：页面经 Services.get().skills 调用，导出参数的默认值（根目录）与组装住在服务里不进页面（目标形态），内联即破层
        exportZip: (scope, options = {}) => Repositories.get().vfsIo.exportBytes({io: deps.vfsIo, projects: deps.projects, scope, format: 'zip', path: options.directoryPath ?? '/', ...(options.fileName != null ? {fileName: options.fileName} : {})}),
    };
}
