/**
 * Default project service（门面）：六个成员全部收进
 * `internal/domain/manager/project/project.manager`（§5.3）——create / copy / deleteByIds
 * 由管理器做，本服务逐方法一行转调，并在管理器返回成功之后发布 PROJECT 领域的事件
 * （管理器只返回事实，不碰事件总线）。依赖不走构造参数：编排经登记表取值属性现取
 * （内部行 projectManager、eventBus），服务不碰连接、不造仓储。
 *
 * @module api/service/project/impl/project.service
 */

import type { Project } from "@/api/model/project/project.js";
import { EVENT_PROJECT_COPY, EVENT_PROJECT_CREATE, EVENT_PROJECT_DELETE } from "@/api/model/events/event-types.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type {SimpleEventBus} from "@/api/common/events/simple-event-bus.js";;
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { ProjectService } from "../port/project.port.js";

/** Project service with VFS template copy on `copy`（门面）。 */
export class DefaultProjectService implements ProjectService {
    private get projectManager() { return CoreContainer.get("projectManager"); }

    /** 进程内事件总线（内部行 eventBus）。 */
    private get eventBus(): SimpleEventBus { return CoreContainer.get("eventBus"); }

    list(): Promise<Result<Project[], AppError>> {
        return this.projectManager.list();
    }

    async getById(id: string): Promise<Result<Project, AppError>> {
        return this.projectManager.getById(id);
    }

    async create(name: string): Promise<Result<Project, AppError>> {
        const created = await this.projectManager.create(name);
        if (created.ok) {
            this.eventBus.publish(EVENT_PROJECT_CREATE, { projectId: created.value.id });
        }
        return created;
    }

    async rename(id: string, name: string): Promise<Result<Project, AppError>> {
        return this.projectManager.rename(id, name);
    }

    async deleteByIds(ids: readonly string[]): Promise<Result<void, AppError>> {
        const deleted = await this.projectManager.deleteByIds(ids);
        if (deleted.ok) {
            this.eventBus.publish(EVENT_PROJECT_DELETE, { projectIds: [...new Set(ids)], sessionIds: deleted.value });
        }
        return deleted.map(() => undefined);
    }

    async copy(id: string): Promise<Result<Project, AppError>> {
        const copied = await this.projectManager.copy(id);
        if (copied.ok) {
            this.eventBus.publish(EVENT_PROJECT_COPY, { projectId: copied.value.id, sourceProjectId: id });
        }
        return copied;
    }
}
