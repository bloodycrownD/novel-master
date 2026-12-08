/** 项目仓储的契约：core 项目 / 会话服务的触点，实现见 ../impl/project.repository.ts。 */
import type {ChatProject, ChatSession} from '@novel-master/core/model/chat';
import type {AppError, Result} from '@novel-master/core/common';

export interface ProjectPort {
    list: () => Promise<ChatProject[]>;
    get: (id: string) => Promise<Result<ChatProject, AppError>>;
    create: (name: string) => Promise<Result<ChatProject, AppError>>;
    rename: (id: string, name: string) => Promise<Result<ChatProject, AppError>>;
    /** 只做标记，不清理数据；项目下有会话正在生成 → `PROJECT_BUSY`。级联删除由 maintenance 的 purge-deleted 任务后台完成。 */
    markDeleted: (ids: readonly string[]) => Promise<Result<void, AppError>>;
    copy: (id: string) => Promise<Result<ChatProject, AppError>>;
    /** 只含顶层会话；子会话用 listChildSessions 展开。 */
    listSessions: (projectId: string) => Promise<Result<ChatSession[], AppError>>;
    listChildSessions: (parentSessionId: string) => Promise<Result<ChatSession[], AppError>>;
}
