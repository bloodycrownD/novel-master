/**
 * 项目域服务实现：侧边栏的唯一出口——页面与 hooks 只调这里。端口面见
 * `../port/projects.port.ts`。
 */
import {Container} from '@/lib/container';
import type {EventSubscription} from '@novel-master/core/common';
import {EVENT_PROJECT_COPY, EVENT_PROJECT_CREATE, EVENT_PROJECT_DELETE} from '@novel-master/core/model/events';
import type {ProjectsService as ProjectsPort} from '../port/projects.port';

// nm-style: keep-public — spec：service 是页面的唯一出口；删除与复制编排收进核心包后
// 本服务是项目仓储的直通面，内联等于让 hook 直调仓储，破坏「页面 → service → repository」分层。
/** 侧边栏的唯一出口：页面与 hooks 只调这里。 */
export class ProjectsService implements ProjectsPort {
    // 依赖取值属性：项目仓储走登记行 projectRepository，事件总线走条目 eventBus，调用时才查登记表。
    private get projectRepository() {
        return Container.get('projectRepository');
    }
    private get eventBus() {
        return Container.get('eventBus');
    }

    /** 关心「项目清单变了」的监听者；第一个监听者进来时才去订 core 的事件。 */
    private readonly changeListeners = new Set<() => void>();
    private changeSubscriptions: EventSubscription[] | null = null;

    list() { return this.projectRepository.list(); }
    getById(id: string) { return this.projectRepository.getById(id); }
    create(name: string) { return this.projectRepository.create(name); }
    rename(id: string, name: string) { return this.projectRepository.rename(id, name); }
    deleteByIds(ids: readonly string[]) { return this.projectRepository.deleteByIds(ids); }
    copy(id: string) { return this.projectRepository.copy(id); }

    /** 项目清单可能变了（新建、复制、删除）时通知；返回退订函数。 */
    subscribeChanges(listener: () => void): () => void {
        this.changeListeners.add(listener);
        this.changeSubscriptions ??= [
            EVENT_PROJECT_CREATE,
            EVENT_PROJECT_COPY,
            EVENT_PROJECT_DELETE,
        ].map((eventType) => this.eventBus.subscribe(eventType, () => {
            for (const each of this.changeListeners) each();
        }));
        return () => {
            this.changeListeners.delete(listener);
        };
    }
}
