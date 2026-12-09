/**
 * 技能域服务实现：供技能页面 / 组件做技能读写与技能包（ZIP）导入导出。
 * 页面只经 `Services.get('skills')` 取用（@/lib/service/registry），不直接碰 runtime。
 * 方法面与随迁类型见
 * `../port/skills.port.ts`。
 */
import type {SkillsService, SkillsServiceDeps} from '../port/skills.port';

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
        // nm-style: keep-public — 服务契约成员：页面经 Services.get('skills') 调用，导出参数的默认值（目录名）与组装住在服务里不进页面，内联即破层
        // io 形参过渡保留（W1）：exportBytes 的 io 收进仓储行懒 deps 随 W4 vfsIoRepo 真化收拢（spec §6.2），届时改 deps.vfsIoRepo.exportBytes({format, path, …})。
        exportZip: (directoryPath, options = {}) => deps.vfsIoRepo.exportBytes({io: deps.vfsIo, format: 'zip', path: directoryPath, ...(options.fileName != null ? {fileName: options.fileName} : {})}),
    };
}
