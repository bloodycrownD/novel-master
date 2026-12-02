/** 会话仓储的契约：core 会话服务的触点，实现见 ../impl/session.repository.ts。 */
import type {ChatSession} from '@novel-master/core/chat';
import type {AppError, Result} from '@novel-master/core/errors';

export interface SessionPort {
    listByProject: (projectId: string) => Promise<Result<ChatSession[], AppError>>;
    create: (projectId: string, title?: string | null) => Promise<Result<ChatSession, AppError>>;
    rename: (id: string, title: string) => Promise<Result<ChatSession, AppError>>;
    /** 只落复制占位（`copy_status='copying'`），不搬数据；来源忙/复制中 → `SESSION_COPYING`。 */
    copy: (id: string) => Promise<Result<ChatSession, AppError>>;
    /** 只做标记，不清理数据；会话正在生成 → `SESSION_BUSY`。 */
    markDeleted: (ids: readonly string[]) => Promise<Result<void, AppError>>;
    purgeDeleted: () => Promise<Result<number, AppError>>;
    /** 续做/清理上次没做完的复制占位；只处理 `copying`，不自动重试 `failed`。 */
    resumeCopies: () => Promise<Result<void, AppError>>;
}
