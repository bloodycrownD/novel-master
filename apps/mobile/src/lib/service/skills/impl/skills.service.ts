/**
 * 技能域服务实现：供技能页面 / 组件做技能读写与技能包（ZIP）导入导出。
 * 页面只经 `Container.get('skills')` 取用（@/lib/container），不直接碰 runtime。
 * 方法面与随迁类型见
 * `../port/skills.port.ts`。
 */
import {Path, Result, type AppError, type Cancelled, type Completed} from '@novel-master/core/common';
import {VfsRoots} from '@novel-master/core/model/vfs';
import {Container} from '@/lib/container';
import type {SkillsService as SkillsPort, SkillServiceHandle, ProjectServiceHandle} from '../port/skills.port';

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

// nm-style: keep-public — spec：service 是页面的唯一出口；内联会把核心服务与
// 仓储的装配搬进宿主 hook，破坏「页面 → service → repository → core」分层。
/** 技能域服务：页面与 hooks 只调这里。 */
export class SkillsService implements SkillsPort {
    private get coreSkills() { return Container.get('coreSkills'); }

    service(): SkillServiceHandle {
        const core = this.coreSkills();
        return {
            listSkills: (scope, hooks) => core.listSkills(scope, hooks),
            effectiveSkills: projectId => core.effectiveSkills(projectId),
            previewSkillZip: bytes => core.previewSkillZip(bytes),
            importSkillZip: p => core.importSkillZip(p),
            createSkillDoc: p => core.createSkillDoc(p),
            setDisabled: (scope, name, disabled) => core.setDisabled(scope, name, disabled),
            deleteSkill: location => core.deleteSkill(location),
            updateSkillInfo: (location, changes) => core.updateSkillInfo(location, changes),
            moveSkill: (from, to) => core.moveSkill(from, to),
        };
    }

    /** 项目清单（核心 projects 条目直取：`list()` 签名与手机端窄句柄一致，不再现造包装对象）。 */
    get projects(): ProjectServiceHandle {
        return Container.get('projects');
    }

    // nm-style: keep-public — 服务契约成员：页面经 Container.get('skills') 调用，导出参数的默认值（目录名）与组装住在服务里不进页面，内联即破层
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
