/** 会话仓储的契约：core 会话服务的触点，实现见 ../impl/session.repository.ts。 */
import type {ChatSession} from '@novel-master/core/model/chat';
import type {AppError, Result} from '@novel-master/core/common';

export interface SessionPort {
    listByProject: (projectId: string) => Promise<Result<ChatSession[], AppError>>;
    /** `autoTitlePrefix` 传入时由核心按项目内现有命名起名去重编号（spec §二 R17，裁决 I）。 */
    create: (projectId: string, options?: {title?: string | null; autoTitlePrefix?: string}) => Promise<Result<ChatSession, AppError>>;
    rename: (id: string, title: string) => Promise<Result<ChatSession, AppError>>;
    /** 只落复制占位（`copy_status='copying'`），不搬数据；来源忙/复制中 → `SESSION_COPYING`。 */
    copy: (id: string) => Promise<Result<ChatSession, AppError>>;
    /** 只做标记，不清理数据；会话正在生成 → `SESSION_BUSY`。级联删除由 maintenance 的 purge-deleted 任务后台完成。 */
    markDeleted: (ids: readonly string[]) => Promise<Result<void, AppError>>;
    /** 续做/清理上次没做完的复制占位；只处理 `copying`，不自动重试 `failed`。 */
    resumeCopies: () => Promise<Result<void, AppError>>;
}
