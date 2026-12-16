import type { Session } from '@novel-master/core/model/session';
import type { SessionService } from '@novel-master/core/service/session';
import type {AppError, Result} from '@novel-master/core/common';
import {CoreServices} from '@novel-master/core/registry';
import type {SessionPort} from '../port/session.port';

// nm-style: keep-public — SessionPort 端口适配器：把 core SessionService 组装成 mobile 端口形态，经登记表 sessionRepository 行供给消费方（调用方不 import impl 是仓储分层的目的）。
/** core 会话服务的唯一触点；依赖经取值属性现取，不持整个 runtime。 */
export class SessionRepository implements SessionPort {
    /** core 会话服务（核心行 sessions）：调用时才查核心登记表，不攥本代实例。 */
    private get SessionRuntimeCoreService(): SessionService {
        return CoreServices.get('sessionRuntimeService');
    }

    listByProject(projectId: string): Promise<Result<Session[], AppError>> {
        return this.SessionRuntimeCoreService.listByProject(projectId);
    }

    create(projectId: string, options?: {title?: string | null; autoTitlePrefix?: string}): Promise<Result<Session, AppError>> {
        return this.SessionRuntimeCoreService.create(projectId, options);
    }

    rename(id: string, title: string): Promise<Result<Session, AppError>> {
        return this.SessionRuntimeCoreService.rename(id, title);
    }

    /** 只落复制占位（`copy_status='copying'`），不搬数据；来源忙/复制中 → `SESSION_COPYING`。 */
    copy(id: string): Promise<Result<Session, AppError>> {
        return this.SessionRuntimeCoreService.copy(id);
    }

    /** 只做标记，不清理数据；会话正在生成 → `SESSION_BUSY`。 */
    markDeleted(ids: readonly string[]): Promise<Result<void, AppError>> {
        return this.SessionRuntimeCoreService.delete(ids);
    }

    /** 续做/清理上次没做完的复制占位；只处理 `copying`，不自动重试 `failed`。 */
    resumeCopies(): Promise<Result<void, AppError>> {
        return this.SessionRuntimeCoreService.resumeCopies();
    }
}
