/**
 * Default session service（门面）：应用侧唯一入口，方法体只剩对
 * manager/chat/session.manager 的转调（core-api-internal 阶段二裁定五）。
 *
 * 实现整体沉没在 `internal/domain/manager/chat/session.manager`；createSubSession
 * 仅内部（run-agent-turn 开子会话）在用、不进本门面，消费方直接注入管理器。
 *
 * @module service/chat/impl/session.service
 */

import type { ChatSession } from "@/api/model/chat/session.js";
import type { SessionAgentConfig, SessionAgentConfigPatch } from "@/api/model/chat/session-agent-config.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { DefaultSessionManager } from "@/internal/domain/manager/chat/session.manager.js";
import type { SessionManagerDeps } from "@/internal/domain/manager/chat/session.manager.js";
import type { SessionService } from "../port/session.port.js";

/**
 * Session service facade; `create` copies project template into session VFS.
 */
export class DefaultSessionService implements SessionService {
    private readonly manager: DefaultSessionManager;

    constructor(deps: SessionManagerDeps) {
        this.manager = new DefaultSessionManager(deps);
    }

    listByProject(projectId: string): Promise<Result<ChatSession[], AppError>> {
        return this.manager.listByProject(projectId);
    }

    listByParentSession(parentSessionId: string): Promise<Result<ChatSession[], AppError>> {
        return this.manager.listByParentSession(parentSessionId);
    }

    get(id: string): Promise<Result<ChatSession, AppError>> {
        return this.manager.get(id);
    }

    create(projectId: string, title?: string | null): Promise<Result<ChatSession, AppError>> {
        return this.manager.create(projectId, title);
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
}
