/** 项目仓储的契约：core 项目服务的触点，实现见 ../impl/project.repository.ts。 */
import type {ChatProject} from '@novel-master/core/model/chat';
import type {AppError, Result} from '@novel-master/core/common';

export interface ProjectPort {
    list: () => Promise<ChatProject[]>;
    getById: (id: string) => Promise<Result<ChatProject, AppError>>;
    create: (name: string) => Promise<Result<ChatProject, AppError>>;
    rename: (id: string, name: string) => Promise<Result<ChatProject, AppError>>;
    /** 只做标记，不清理数据；项目不存在或已删除 → `CHAT_NOT_FOUND`，项目下有会话正在生成 → `PROJECT_BUSY`。数据留到用户手动点「数据清理」才真删。 */
    deleteByIds: (ids: readonly string[]) => Promise<Result<void, AppError>>;
    copy: (id: string) => Promise<Result<ChatProject, AppError>>;
}
