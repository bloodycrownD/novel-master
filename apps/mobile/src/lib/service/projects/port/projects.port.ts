/**
 * 项目域服务端口：侧边栏的唯一出口——页面与 hooks 只调这里。描述项目清单读写、
 * 批量删除与复制（防重与失败分支由核心包承担）。实现住 `impl/projects.service.ts`。
 */
import type {ChatProject} from '@novel-master/core/model/chat';
import type {Result, AppError} from '@novel-master/core/common';

export interface ProjectsService {
    list(): Promise<ChatProject[]>;
    /** 单项目元数据读取（项目仓储 getById 的薄委托）。 */
    getById(id: string): Promise<Result<ChatProject, AppError>>;
    create(name: string): Promise<Result<ChatProject, AppError>>;
    rename(id: string, name: string): Promise<Result<ChatProject, AppError>>;
    /** 只做标记，不清理数据；项目不存在或已删除 → `CHAT_NOT_FOUND`，项目下有会话正在生成 → `PROJECT_BUSY`。 */
    deleteByIds(ids: readonly string[]): Promise<Result<void, AppError>>;
    copy(id: string): Promise<Result<ChatProject, AppError>>;
}
