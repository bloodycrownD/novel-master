/**
 * 技能域服务的出口：供技能页面 / 组件做技能读写与技能包（ZIP）导入导出。
 * 页面只经 `Services.get().skills` 取用，不直接碰 runtime。
 *
 * 统一路径模型：技能目录在单树上的绝对前缀 `/meta/skills/{name}`（global）与
 * `/projects/{pid}/meta/skills/{name}`（project），域归属由路径本身编码。
 */
import {Result, type AppError} from '@novel-master/core/errors';
import type {ProjectService} from '@novel-master/core/chat';
import type {SkillService} from '@novel-master/core/skills';
import type {VfsIoService, VfsService} from '@novel-master/core/vfs';
import {Repositories} from '@/lib/repository/repositories';

export interface SkillsServiceDeps {
    readonly skills: () => SkillService;
    /** 单树 VFS（统一路径模型唯一服务）：技能详情页的文件浏览器数据源。 */
    readonly vfs: () => VfsService;
    readonly vfsIo: VfsIoService;
    /** 项目清单（新建技能弹窗的项目下拉）。 */
    readonly projects: ProjectService;
}

export interface SkillsService {
    /** 惰性工厂：每次调用新建一个 core SkillService（与 `runtime.skills()` 一致）。 */
    readonly service: () => SkillService;
    /** 单树 VFS：技能详情页（设置页，不经 runtime）的浏览器数据源出口。 */
    readonly vfs: () => VfsService;
    readonly vfsIo: VfsIoService;
    readonly projects: ProjectService;
    /** 导出技能目录子树为 ZIP（绝对路径定位目录；经系统「另存为」，用户取消返回 'cancelled'）。 */
    exportZip(directoryPath: string, options?: {fileName?: string}): Promise<Result<'saved' | 'cancelled', AppError>>;
}

// nm-style: keep-public — spec：service 是页面的唯一出口（接口+工厂形态）；ServiceFactory 是唯一调用方，内联会把域装配搬进工厂
// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
export function createSkillsService(deps: SkillsServiceDeps): SkillsService {
    return {
        service: deps.skills,
        vfs: deps.vfs,
        vfsIo: deps.vfsIo,
        projects: deps.projects,
        // nm-style: keep-public — 服务契约成员：页面经 Services.get().skills 调用，导出参数的默认值（目录名）与组装住在服务里不进页面，内联即破层
        exportZip: (directoryPath, options = {}) => Repositories.get().vfsIo.exportBytes({io: deps.vfsIo, format: 'zip', path: directoryPath, ...(options.fileName != null ? {fileName: options.fileName} : {})}),
    };
}
