/**
 * 项目域服务实现：侧边栏的唯一出口——页面与 hooks 只调这里。端口面见
 * `../port/projects.port.ts`。
 */
import {Container} from '@/lib/container';
import type {ProjectsService as ProjectsPort} from '../port/projects.port';

// nm-style: keep-public — spec：service 是页面的唯一出口；删除与复制编排收进核心包后
// 本服务是项目仓储的直通面，内联等于让 hook 直调仓储，破坏「页面 → service → repository」分层。
/** 侧边栏的唯一出口：页面与 hooks 只调这里。 */
export class ProjectsService implements ProjectsPort {
    // 依赖取值属性：项目仓储走登记行 projectRepository，调用时才查登记表。
    private get projectRepository() {
        return Container.get('projectRepository');
    }

    list() { return this.projectRepository.list(); }
    getById(id: string) { return this.projectRepository.getById(id); }
    create(name: string) { return this.projectRepository.create(name); }
    rename(id: string, name: string) { return this.projectRepository.rename(id, name); }
    deleteByIds(ids: readonly string[]) { return this.projectRepository.deleteByIds(ids); }
    copy(id: string) { return this.projectRepository.copy(id); }
}
