/**
 * Default session runtime service（§5.2 切片门面）：run 时段会话读口的门面服务
 * ——方法面 = SessionRuntimeService 切片端口全量（SessionService 端口面 ∪
 * agent 链建子会话的 createSubSession），逐成员一行转调持有的管理器实例。
 *
 * @module service/chat/impl/session-runtime.service
 */

import type { ChatSession } from "@/api/model/chat/session.js";
import type { SessionAgentConfig, SessionAgentConfigPatch } from "@/api/model/chat/session-agent-config.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import { DefaultSessionManager } from "@/internal/domain/manager/chat/session.manager.js";
import type { SessionRuntimeService } from "../port/runtime-slice.port.js";

/**
 * run 时段会话读口门面：SessionService 端口面 ∪ createSubSession。
 */
export class DefaultSessionRuntimeService implements SessionRuntimeService {
    private readonly manager: DefaultSessionManager = new DefaultSessionManager();

    listByProject(projectId: string): Promise<Result<ChatSession[], AppError>> {
        return this.manager.listByProject(projectId);
    }

    listByParentSession(parentSessionId: string): Promise<Result<ChatSession[], AppError>> {
        return this.manager.listByParentSession(parentSessionId);
    }

    get(id: string): Promise<Result<ChatSession, AppError>> {
        return this.manager.get(id);
    }

    create(projectId: string, options?: {title?: string | null; autoTitle?: boolean}): Promise<Result<ChatSession, AppError>> {
        return this.manager.create(projectId, options);
    }

    rename(id: string, title: string): Promise<Result<ChatSession, AppError>> {
        return this.manager.rename(id, title);
    }

    delete(ids: readonly string[]): Promise<Result<void, AppError>> {
        return this.manager.delete(ids);
    }

    copy(id: string): Promise<Result<ChatSession, AppError>> {
        return this.manager.copy(id);
    }

    resumeCopies(): Promise<Result<void, AppError>> {
        return this.manager.resumeCopies();
    }

    pullSessionTemplate(sessionId: string): Promise<Result<void, AppError>> {
        return this.manager.pullSessionTemplate(sessionId);
    }

    pushSessionTemplate(sessionId: string): Promise<Result<void, AppError>> {
        return this.manager.pushSessionTemplate(sessionId);
    }

    getComposerDraftJson(id: string): Promise<Result<string | null, AppError>> {
        return this.manager.getComposerDraftJson(id);
    }

    setComposerDraftJson(id: string, draftJson: string | null): Promise<Result<boolean, AppError>> {
        return this.manager.setComposerDraftJson(id, draftJson);
    }

    getSessionAgentConfig(id: string): Promise<Result<SessionAgentConfig, AppError>> {
        return this.manager.getSessionAgentConfig(id);
    }

    updateSessionAgentConfig(id: string, patch: SessionAgentConfigPatch): Promise<Result<SessionAgentConfig, AppError>> {
        return this.manager.updateSessionAgentConfig(id, patch);
    }

    /** 建子会话（agent 链 P0-3）：切片消费链经门面转调同一管理器方法。 */
    createSubSession(parentSessionId: string, projectId: string, title?: string | null): Promise<Result<ChatSession, AppError>> {
        return this.manager.createSubSession(parentSessionId, projectId, title);
    }
}
