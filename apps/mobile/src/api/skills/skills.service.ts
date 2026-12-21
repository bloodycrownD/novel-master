/**
 * 技能在手机端的服务：直接实现核心包的 SkillService 端口并逐个方法薄转发。
 * 手机端多出来的只有技能目录导出 ZIP 的宿主动作（目录解析 + 系统另存）。
 *
 * @module api/skills/skills.service
 */
import {Path, Result, type AppError, type Cancelled, type Completed} from '@novel-master/core/common';
import type {EffectiveSkill, Skill, SkillChanges, SkillInsertParams, SkillLocation, SkillLocationFilter} from '@novel-master/core/model/skills';
import type {SkillService as CoreSkillPort} from '@novel-master/core/service/skills';
import {CoreServices} from '@novel-master/core/registry';
import {VfsRoots} from '@novel-master/core/model/vfs';
import {Container} from '@/lib/container';

/** 根目录导出的备用名（`/` 导出全树，无项目归属可解析）。 */
const WORKSPACE_FALLBACK_ZIP_NAME = 'workspace.zip';

/** 单目录导出 ZIP 的默认名：精确项目根取项目名，否则取目录末段，再兜底 workspace.zip。 */
async function resolveDirectoryZipName(directoryPath: string): Promise<string> {
    const projectId = VfsRoots.projectIdOfPath(directoryPath);
    if (projectId != null && directoryPath === VfsRoots.projectRoot(projectId)) {
        const project = await Container.get('projectService').getById(projectId);
        const projectName = project.ok ? project.value.name : null;
        return projectName != null ? `${projectName}.zip` : WORKSPACE_FALLBACK_ZIP_NAME;
    }
    const base = Path.basename(directoryPath);
    return base !== '/' && base !== '' ? `${base}.zip` : WORKSPACE_FALLBACK_ZIP_NAME;
}

export class SkillsService implements CoreSkillPort {
    private get coreSkills(): CoreSkillPort {
        return CoreServices.get('skillsService');
    }

    queryByLocation(location: SkillLocationFilter): Promise<Result<Skill[], AppError>> {
        return this.coreSkills.queryByLocation(location);
    }

    queryValidSkillByProjectId(projectId: string): Promise<Result<EffectiveSkill[], AppError>> {
        return this.coreSkills.queryValidSkillByProjectId(projectId);
    }

    insert(params: SkillInsertParams): Promise<Result<void, AppError>> {
        return this.coreSkills.insert(params);
    }

    updateByParams(changes: SkillChanges): Promise<Result<void, AppError>> {
        return this.coreSkills.updateByParams(changes);
    }

    deleteByParams(location: SkillLocation): Promise<Result<void, AppError>> {
        return this.coreSkills.deleteByParams(location);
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
        const exported = await Container.get('vfsIoService').exportZip({baseDirectory: directory, paths: [directory]});
        if (!exported.ok) {
            return Result.err(exported.error);
        }
        const zipName = options.fileName ?? (await resolveDirectoryZipName(directory));
        return Container.get('vfsIoDocumentManager').saveExportBytes(exported.value, zipName);
    }
}
