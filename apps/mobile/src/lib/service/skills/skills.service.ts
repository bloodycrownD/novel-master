/**
 * 技能域服务的出口：供技能页面 / 组件做技能读写与技能包（ZIP）导入导出。
 * 页面只经 `Services.get().skills` 取用，不直接碰 runtime，也拿不到核心包的
 * 服务对象——四个成员全是手机端窄句柄（闭包薄委托核心服务），方法面 = 界面
 * 实际调用过的核心方法并集；`service()/vfs()` 保持惰性工厂形状（每次调用
 * 新建一个核心服务实例再包成句柄，与 `runtime.skills()` 一致）。
 *
 * 统一路径模型：技能目录在单树上的绝对前缀 `/meta/skills/{name}`（global）与
 * `/projects/{pid}/meta/skills/{name}`（project），域归属由路径本身编码。
 */
import type {LongTaskHooks} from '@novel-master/core/abort';
import type {ChatProject, ProjectService} from '@novel-master/core/chat';
import {Result, type AppError, type Outcome} from '@novel-master/core/errors';
import type {SkillService, EffectiveSkill, SkillDomain, SkillListScope, SkillListItem, SkillLocation, SkillMoveTarget} from '@novel-master/core/skills';
import type {VfsImportOutcome, VfsImportRequest, VfsIoService, VfsService} from '@novel-master/core/vfs';
import type {VfsServiceHandle} from '@/lib/service/files/files.service';
import {Repositories} from '@/lib/repository/repositories';

/** writeSkillFile 参数（核心包桶文件未导出该类型，按原字段形状内联）。 */
export interface SkillWriteParams {
    readonly domain?: SkillDomain;
    readonly name: string;
    readonly path?: string;
    readonly content: string;
    readonly projectId?: string;
    readonly builtinSeed?: boolean;
}

/** updateSkillInfo 的变更字段：至少一项，未提交字段不动（核心包桶文件未导出该类型，按原字段形状内联）。 */
export interface SkillInfoChanges {
    readonly newName?: string;
    readonly description?: string;
    readonly displayName?: string;
}

/**
 * 技能核心服务的手机端窄句柄：技能界面/hooks 实际调用过的核心方法并集
 * （清单 / 合并视图 / 写文件 / 保留名新建门 / 启停 / 删除 / 改信息 / 跨范围移动）。
 */
export interface SkillServiceHandle {
    listSkills(scope: SkillListScope, hooks?: LongTaskHooks): Promise<Outcome<SkillListItem[]>>;
    effectiveSkills(projectId: string): Promise<Result<EffectiveSkill[], AppError>>;
    writeSkillFile(p: SkillWriteParams): Promise<Result<{version: number}, AppError>>;
    assertSkillNameNotReservedForCreate(domain: SkillDomain, name: string, projectId?: string): Promise<Result<void, AppError>>;
    setDisabled(scope: SkillListScope, name: string, disabled: boolean): Promise<Result<void, AppError>>;
    deleteSkill(location: SkillLocation): Promise<Result<void, AppError>>;
    updateSkillInfo(location: SkillLocation, changes: SkillInfoChanges): Promise<Result<void, AppError>>;
    moveSkill(from: SkillLocation, to: SkillMoveTarget): Promise<Result<void, AppError>>;
}

/** 技能 ZIP 导入通道的手机端窄句柄（技能表单页导入落盘的唯一调用）。 */
export interface VfsIoServiceHandle {
    import(req: VfsImportRequest): Promise<Result<VfsImportOutcome, AppError>>;
}

/** 项目清单的手机端窄句柄（新建技能弹窗的项目下拉）。 */
export interface ProjectServiceHandle {
    list(): Promise<ChatProject[]>;
}

export interface SkillsServiceDeps {
    readonly skills: () => SkillService;
    /** 单树 VFS（统一路径模型唯一服务）：技能详情页的文件浏览器数据源。 */
    readonly vfs: () => VfsService;
    readonly vfsIo: VfsIoService;
    /** 项目清单（新建技能弹窗的项目下拉）。 */
    readonly projects: ProjectService;
}

export interface SkillsService {
    /** 惰性工厂：每次调用新建一个核心 SkillService 并包成手机端句柄（与 `runtime.skills()` 一致）。 */
    readonly service: () => SkillServiceHandle;
    /** 单树 VFS：技能详情页 / 移动选目录页（设置页，不经 runtime）的浏览器数据源出口。 */
    readonly vfs: () => VfsServiceHandle;
    readonly vfsIo: VfsIoServiceHandle;
    readonly projects: ProjectServiceHandle;
    /** 导出技能目录子树为 ZIP（绝对路径定位目录；经系统「另存为」，用户取消返回 'cancelled'）。 */
    exportZip(directoryPath: string, options?: {fileName?: string}): Promise<Result<'saved' | 'cancelled', AppError>>;
}

// nm-style: keep-public — spec：service 是页面的唯一出口（接口+工厂形态）；ServiceFactory 是唯一调用方，内联会把域装配搬进工厂
// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
export function createSkillsService(deps: SkillsServiceDeps): SkillsService {
    return {
        service: () => {
            const core = deps.skills();
            return {
                listSkills: (scope, hooks) => core.listSkills(scope, hooks),
                effectiveSkills: projectId => core.effectiveSkills(projectId),
                writeSkillFile: p => core.writeSkillFile(p),
                assertSkillNameNotReservedForCreate: (domain, name, projectId) => core.assertSkillNameNotReservedForCreate(domain, name, projectId),
                setDisabled: (scope, name, disabled) => core.setDisabled(scope, name, disabled),
                deleteSkill: location => core.deleteSkill(location),
                updateSkillInfo: (location, changes) => core.updateSkillInfo(location, changes),
                moveSkill: (from, to) => core.moveSkill(from, to),
            };
        },
        vfs: () => {
            const vfs = deps.vfs();
            return {
                list: (dir, options) => vfs.list(dir, options),
                relativePath: (path, base) => vfs.relativePath(path, base),
                mkdir: path => vfs.mkdir(path),
                read: path => vfs.read(path),
                write: (path, content) => vfs.write(path, content),
                delete: (path, options) => vfs.delete(path, options),
                renamePath: (from, to, options) => vfs.renamePath(from, to, options),
                renamePrefix: (oldDir, newDir) => vfs.renamePrefix(oldDir, newDir),
            };
        },
        vfsIo: {import: req => deps.vfsIo.import(req)},
        projects: {list: () => deps.projects.list()},
        // nm-style: keep-public — 服务契约成员：页面经 Services.get().skills 调用，导出参数的默认值（目录名）与组装住在服务里不进页面，内联即破层
        exportZip: (directoryPath, options = {}) => Repositories.get().vfsIo.exportBytes({io: deps.vfsIo, format: 'zip', path: directoryPath, ...(options.fileName != null ? {fileName: options.fileName} : {})}),
    };
}
