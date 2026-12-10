/**
 * 技能域服务端口：供技能页面 / 组件做技能读写与技能包（ZIP）导入导出的方法面。
 * 页面只经 `Services.get('skills')` 取用（@/lib/service/registry），不直接碰 runtime，
 * 也拿不到核心包的
 * 服务对象——成员全是手机端窄句柄，方法面 = 界面实际调用过的核心方法并集；
 * `service()/vfs()` 保持惰性工厂形状（每次调用新建一个核心服务实例再包成句柄，
 * 与 `runtime.skills()` 一致）。实现住 `impl/skills.service.ts`。
 *
 * 统一路径模型：技能目录在单树上的绝对前缀 `/meta/skills/{name}`（global）与
 * `/projects/{pid}/meta/skills/{name}`（project），域归属由路径本身编码。
 */
import type {LongTaskHooks} from '@novel-master/core/model/abort';
import type {ChatProject} from '@novel-master/core/model/chat';
import type {ProjectService} from '@novel-master/core/service/chat';
import type {AppError, Outcome, Result} from '@novel-master/core/common';
import type {SkillService, SkillListScope, SkillListItem, SkillLocation, SkillMoveTarget} from '@novel-master/core/service/skills';
import type {EffectiveSkill, SkillDomain, SkillDocBodyVariant, SkillImportOutcome, SkillZipPreview} from '@novel-master/core/model/skills';
import type {VfsService} from '@novel-master/core/service/vfs';
import type {VfsServiceHandle} from '@/lib/service/service-set.port';
import type {VfsIoPort} from '@/lib/repository/vfs-io/port/vfs-io.port';

/** updateSkillInfo 的变更字段：至少一项，未提交字段不动（核心包桶文件未导出该类型，按原字段形状内联）。 */
export interface SkillInfoChanges {
    readonly newName?: string;
    readonly description?: string;
    readonly displayName?: string;
}

/** importSkillZip 入参（R2 编排住核心：域内查重 → 预检 → 保留名门 → 技能根 join → zip 落盘 → 不一致时重写 front matter）。 */
export interface SkillZipImportParams {
    readonly domain: SkillDomain;
    readonly projectId?: string;
    readonly bytes: Uint8Array;
    readonly name: string;
    readonly displayName?: string;
    readonly description: string;
}

/** createSkillDoc 入参（R2 编排住核心：域内查重 → SKILL.md 模板落盘，展示名与目录名不同才补 displayName 字段）。 */
export interface SkillDocCreateParams {
    readonly domain: SkillDomain;
    readonly projectId?: string;
    readonly name: string;
    readonly displayName?: string;
    readonly description: string;
    readonly bodyVariant?: SkillDocBodyVariant;
}

/**
 * 技能核心服务的手机端窄句柄：技能界面/hooks 实际调用过的核心方法并集
 * （清单 / 合并视图 / zip 预检 / zip 导入 / 新建文档 / 启停 / 删除 / 改信息 / 跨范围移动；
 * 查重、保留名门、技能根 join、落盘与 front matter 重写全在核心编排内）。
 */
export interface SkillServiceHandle {
    listSkills(scope: SkillListScope, hooks?: LongTaskHooks): Promise<Outcome<SkillListItem[]>>;
    effectiveSkills(projectId: string): Promise<Result<EffectiveSkill[], AppError>>;
    previewSkillZip(bytes: Uint8Array): Promise<Result<SkillZipPreview, AppError>>;
    importSkillZip(p: SkillZipImportParams): Promise<Result<SkillImportOutcome, AppError>>;
    createSkillDoc(p: SkillDocCreateParams): Promise<Result<SkillImportOutcome, AppError>>;
    setDisabled(scope: SkillListScope, name: string, disabled: boolean): Promise<Result<void, AppError>>;
    deleteSkill(location: SkillLocation): Promise<Result<void, AppError>>;
    updateSkillInfo(location: SkillLocation, changes: SkillInfoChanges): Promise<Result<void, AppError>>;
    moveSkill(from: SkillLocation, to: SkillMoveTarget): Promise<Result<void, AppError>>;
}

/** 项目清单的手机端窄句柄（新建技能弹窗的项目下拉）。 */
export interface ProjectServiceHandle {
    list(): Promise<ChatProject[]>;
}

export interface SkillsServiceDeps {
    readonly skills: () => SkillService;
    /** 单树 VFS（统一路径模型唯一服务）：技能详情页的文件浏览器数据源。 */
    readonly vfs: () => VfsService;
    /** VFS 导入导出仓储：exportZip 走 exportBytes 落盘（io 形参过渡保留，W4 随仓储行真化收拢，spec §6.2）。 */
    readonly vfsIoRepo: VfsIoPort;
    /** 项目清单（新建技能弹窗的项目下拉）。 */
    readonly projects: ProjectService;
}

export interface SkillsService {
    /** 惰性工厂：每次调用新建一个核心 SkillService 并包成手机端句柄（与 `runtime.skills()` 一致）。 */
    readonly service: () => SkillServiceHandle;
    /** 单树 VFS：技能详情页 / 移动选目录页（设置页，不经 runtime）的浏览器数据源出口。 */
    readonly vfs: () => VfsServiceHandle;
    readonly projects: ProjectServiceHandle;
    /** 导出技能目录子树为 ZIP（绝对路径定位目录；经系统「另存为」，用户取消返回 'cancelled'）。 */
    exportZip(directoryPath: string, options?: {fileName?: string}): Promise<Result<'saved' | 'cancelled', AppError>>;
}
