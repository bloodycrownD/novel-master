/**
 * 技能域服务实现：供技能页面 / 组件做技能读写与技能包（ZIP）导入导出。
 * 页面只经 `Container.get('skills')` 取用（@/lib/container），不直接碰 runtime。
 * 方法面与随迁类型见
 * `../port/skills.port.ts`。
 */
import {Container} from '@/lib/container';
import type {SkillsService as SkillsPort, SkillServiceHandle, ProjectServiceHandle} from '../port/skills.port';

// nm-style: keep-public — spec：service 是页面的唯一出口；内联会把核心服务与
// 仓储的装配搬进宿主 hook，破坏「页面 → service → repository → core」分层。
/** 技能域服务：页面与 hooks 只调这里。 */
export class SkillsService implements SkillsPort {
    private get coreSkills() { return Container.get('coreSkills'); }
    private get vfsIoRepository() { return Container.get('vfsIoRepository'); }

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
    exportZip(directoryPath: string, options: {fileName?: string} = {}) {
        return this.vfsIoRepository.exportBytes({format: 'zip', path: directoryPath, ...(options.fileName != null ? {fileName: options.fileName} : {})});
    }
}
