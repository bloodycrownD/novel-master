import type {ChatSession} from '@novel-master/core/model/chat';
import type {SessionService} from '@novel-master/core/service/chat';
import type {AppError, Result} from '@novel-master/core/common';
import type {SessionPort} from '../port/session.port';

// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
// nm-style: keep-public — SessionPort 端口适配器工厂：把 core SessionService 组装成 mobile 端口形态，经登记表 sessionRepo 行供给消费方（调用方不 import impl 是仓储分层的目的）。
/** core 会话服务的唯一触点；只收它封装的会话服务对象，不持整个 runtime。 */
export function createSessionRepository(deps: {sessions: SessionService}): SessionPort {
    return {
        listByProject: (projectId: string): Promise<Result<ChatSession[], AppError>> => deps.sessions.listByProject(projectId),
        create: (projectId: string, options?: {title?: string | null; autoTitle?: boolean}): Promise<Result<ChatSession, AppError>> => deps.sessions.create(projectId, options),
        rename: (id: string, title: string): Promise<Result<ChatSession, AppError>> => deps.sessions.rename(id, title),
        /** 只落复制占位（`copy_status='copying'`），不搬数据；来源忙/复制中 → `SESSION_COPYING`。 */
        copy: (id: string): Promise<Result<ChatSession, AppError>> => deps.sessions.copy(id),
        /** 只做标记，不清理数据；会话正在生成 → `SESSION_BUSY`。 */
        markDeleted: (ids: readonly string[]): Promise<Result<void, AppError>> => deps.sessions.delete(ids),
        /** 续做/清理上次没做完的复制占位；只处理 `copying`，不自动重试 `failed`。 */
        resumeCopies: (): Promise<Result<void, AppError>> => deps.sessions.resumeCopies(),
    };
}

export type SessionRepository = SessionPort;
