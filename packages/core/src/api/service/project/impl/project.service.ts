/**
 * Default project service（门面）：六个成员全部收进
 * `internal/domain/manager/project/project.manager`（§5.3）——create / copy / deleteByIds
 * 的事务编排与 list / getById / rename 的单次读写体（含 ChatEntity.rename 骨架）都已逐字搬入
 * 管理器，本服务逐方法一行转调。依赖不走构造参数：编排经登记表取值属性现取（内部行
 * projectManager），服务不碰连接、不造仓储。
 *
 * @module api/service/project/impl/project.service
 */

import type { ChatProject } from "@/api/model/chat/project.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import type { ProjectService } from "../port/project.port.js";

/**
 * Project service with VFS template copy on `copy`（门面）。
 */
export class DefaultProjectService implements ProjectService {
    private get projectManager() { return CoreContainer.get("projectManager"); }

    list(): Promise<ChatProject[]> {
        return this.projectManager.list();
    }

    async getById(id: string): Promise<Result<ChatProject, AppError>> {
        return this.projectManager.getById(id);
    }

    async create(name: string): Promise<Result<ChatProject, AppError>> {
        return this.projectManager.create(name);
    }

    async rename(id: string, name: string): Promise<Result<ChatProject, AppError>> {
        return this.projectManager.rename(id, name);
    }

    async deleteByIds(ids: readonly string[]): Promise<Result<void, AppError>> {
        return this.projectManager.deleteByIds(ids);
    }

    async copy(id: string): Promise<Result<ChatProject, AppError>> {
        return this.projectManager.copy(id);
    }
}
