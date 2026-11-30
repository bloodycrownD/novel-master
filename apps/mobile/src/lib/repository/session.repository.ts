import type {ChatSession, SessionService} from '@novel-master/core/chat';
import type {AppError, Result} from '@novel-master/core/errors';

// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
/** core 会话服务的唯一触点；只收它封装的会话服务对象，不持整个 runtime。 */
export function createSessionRepository(sessions: SessionService) {
    return {
        listByProject: (projectId: string): Promise<Result<ChatSession[], AppError>> => sessions.listByProject(projectId),
        get: (id: string): Promise<Result<ChatSession, AppError>> => sessions.get(id),
        create: (projectId: string, title?: string | null): Promise<Result<ChatSession, AppError>> => sessions.create(projectId, title),
        rename: (id: string, title: string): Promise<Result<ChatSession, AppError>> => sessions.rename(id, title),
        /** 只落复制占位（`copy_status='copying'`），不搬数据；来源忙/复制中 → `SESSION_COPYING`。 */
        copy: (id: string): Promise<Result<ChatSession, AppError>> => sessions.copy(id),
        /** 只做标记，不清理数据；会话正在生成 → `SESSION_BUSY`。 */
        markDeleted: (ids: readonly string[]): Promise<Result<void, AppError>> => sessions.delete(ids),
        purgeDeleted: (): Promise<Result<number, AppError>> => sessions.purgeDeleted(),
        /** 续做/清理上次没做完的复制占位；只处理 `copying`，不自动重试 `failed`。 */
        resumeCopies: (): Promise<Result<void, AppError>> => sessions.resumeCopies(),
    };
}

export type SessionRepository = ReturnType<typeof createSessionRepository>;
