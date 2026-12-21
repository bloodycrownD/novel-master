/**
 * 项目在手机端的服务：直接实现核心包的项目端口并薄转发。
 * 删除只标记，数据留到用户手动点「数据清理」时才真删。
 *
 * @module api/project/project.service
 */
import type {AppError, Result} from '@novel-master/core/common';
import type {Project} from '@novel-master/core/model/project';
import {CoreServices} from '@novel-master/core/registry';
import type {ProjectService as CoreProjectPort} from '@novel-master/core/service/project';

export class ProjectService implements CoreProjectPort {
    private get projectCoreService(): CoreProjectPort {
        return CoreServices.get('projectService');
    }

    list(): Promise<Result<Project[], AppError>> {
        return this.projectCoreService.list();
    }

    getById(id: string): Promise<Result<Project, AppError>> {
        return this.projectCoreService.getById(id);
    }

    create(name: string): Promise<Result<Project, AppError>> {
        return this.projectCoreService.create(name);
    }

    rename(id: string, name: string): Promise<Result<Project, AppError>> {
        return this.projectCoreService.rename(id, name);
    }

    /** 只做标记，不清理数据；项目不存在或已删除返回 CHAT_NOT_FOUND，项目下有会话正在生成返回 PROJECT_BUSY。 */
    deleteByIds(ids: readonly string[]): Promise<Result<void, AppError>> {
        return this.projectCoreService.deleteByIds(ids);
    }

    copy(id: string): Promise<Result<Project, AppError>> {
        return this.projectCoreService.copy(id);
    }

}
