/**
 * 技能在手机端的服务：直接实现核心包的 SkillService 端口并逐个方法薄转发。
 * 手机端多出来的只有两件宿主动作：技能 ZIP 导出（目录解析 + 系统另存）与导入前的 ZIP 解析。
 * 两件都耗时长，前后发文件树导入导出的开始 / 结束事件，全局加载条据此显示。
 *
 * @module api/skills/skills.service
 */
import {Path, Result, type AppError, type Cancelled, type Completed, type SimpleEventBus} from '@novel-master/core/common';
import {EVENT_VFS_IMPORT_FINISHED, EVENT_VFS_IMPORT_STARTED} from '@novel-master/core/model/events';
import {SkillZip, type Skill, type SkillInsertParams, type SkillLocation, type SkillLocationFilter, type SkillZipInfo} from '@novel-master/core/model/skills';
import type {SkillService as CoreSkillPort} from '@novel-master/core/service/skills';
import {CoreServices} from '@novel-master/core/registry';
import {VfsRoots} from '@novel-master/core/model/vfs';
import {Container} from '@/lib/container';
import type {ProjectService} from '@/api/project/project.service';
import type {VfsIoService} from '@/api/vfs/vfs-io.service';
import type {VfsIoDocumentManager} from '@/lib/manager/vfs-io-document.manager';

/** 根目录导出的备用名（`/` 导出全树，无项目归属可解析）。 */
const WORKSPACE_FALLBACK_ZIP_NAME = 'workspace.zip';

export class SkillsService implements CoreSkillPort {
    private get coreSkills(): CoreSkillPort {
        return CoreServices.get('skillsService');
    }

    private get vfsIoService(): VfsIoService {
        return Container.get('vfsIoService');
    }

    private get vfsIoDocumentManager(): VfsIoDocumentManager {
        return Container.get('vfsIoDocumentManager');
    }

    private get projectService(): ProjectService {
        return Container.get('projectService');
    }

    private get eventBus(): SimpleEventBus {
        return Container.get('eventBus');
    }

    queryByLocation(location: SkillLocationFilter): Promise<Result<Skill[], AppError>> {
        return this.coreSkills.queryByLocation(location);
    }

    queryValidSkillByProjectId(projectId: string): Promise<Result<Skill[], AppError>> {
        return this.coreSkills.queryValidSkillByProjectId(projectId);
    }

    insert(params: SkillInsertParams): Promise<Result<void, AppError>> {
        return this.coreSkills.insert(params);
    }

    updateByParams(location: SkillLocation, skill: Skill): Promise<Result<void, AppError>> {
        return this.coreSkills.updateByParams(location, skill);
    }

    deleteByParams(location: SkillLocation): Promise<Result<void, AppError>> {
        return this.coreSkills.deleteByParams(location);
    }

    /** 解析技能 ZIP 字节（表单预填用）；解析期间发导入开始 / 结束事件，全局加载条显示。 */
    async parseZip(bytes: Uint8Array): Promise<Result<SkillZipInfo, AppError>> {
        this.eventBus.publish(EVENT_VFS_IMPORT_STARTED, {path: 'skill.zip'});
        try {
            return await SkillZip.parse(bytes);
        } finally {
            this.eventBus.publish(EVENT_VFS_IMPORT_FINISHED, {path: 'skill.zip'});
        }
    }

    // nm-style: keep-public — 服务契约成员：页面经 Container.get('skills') 调用，导出参数的默认值（目录名）与组装住在服务里不进页面，内联即破层
    /** 导出技能目录子树为 ZIP（绝对路径定位目录；经系统「另存为」，用户取消返回 Cancelled）。 */
    async exportZip(directoryPath: string, options: {fileName?: string} = {}): Promise<Result<Completed<void> | Cancelled, AppError>> {
        const rawDirectory = directoryPath.trim() === '' ? '/' : directoryPath.trim();
        const normalized = Path.normalize(rawDirectory);
        if (!normalized.ok) {
            return Result.err(normalized.error);
        }
        const directory = normalized.value;
        const exported = await this.vfsIoService.exportZip({baseDirectory: directory, paths: [directory]});
        if (!exported.ok) {
            return Result.err(exported.error);
        }
        const zipName = options.fileName ?? (await this.resolveDirectoryZipName(directory));
        return this.vfsIoDocumentManager.saveExportBytes(exported.value, zipName);
    }

    /** 导出 ZIP 的默认文件名：精确项目根取项目名，否则取目录末段，再兜底 workspace.zip。 */
    private async resolveDirectoryZipName(directoryPath: string): Promise<string> {
        const projectId = VfsRoots.projectIdOfPath(directoryPath);
        if (projectId != null && directoryPath === VfsRoots.projectRoot(projectId)) {
            const project = await this.projectService.getById(projectId);
            const projectName = project.ok ? project.value.name : null;
            return projectName != null ? `${projectName}.zip` : WORKSPACE_FALLBACK_ZIP_NAME;
        }
        const base = Path.basename(directoryPath);
        return base !== '/' && base !== '' ? `${base}.zip` : WORKSPACE_FALLBACK_ZIP_NAME;
    }
}
