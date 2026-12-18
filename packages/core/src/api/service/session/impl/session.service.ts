/**
 * Default session service（门面）：应用侧唯一入口，方法体只剩对
 * manager/session/session.manager 的转调（core-api-internal 阶段二裁定五）。
 * 新建、删除、复制在管理器返回成功之后发布 SESSION 领域的事件（管理器只返回事实，
 * 不碰事件总线）。
 *
 * 实现整体沉没在 `internal/domain/manager/session/session.manager`；createSubSession
 * 仅内部（run-agent-turn 开子会话）在用、不进本门面，消费方直接注入管理器。
 *
 * @module service/session/impl/session.service
 */

import type { Session } from "@/api/model/session/session.js";
import type { SessionAgentConfig } from "@/api/model/chat/session-agent-config.js";
import { EVENT_SESSION_COPY, EVENT_SESSION_CREATE, EVENT_SESSION_DELETE, EVENT_SESSION_RENAME } from "@/api/model/events/event-types.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type {SimpleEventBus} from "@/api/common/events/simple-event-bus.js";;
import type { SessionService } from "../port/session.port.js";

/**
 * Session service facade; `create` copies project template into session VFS.
 */
export class DefaultSessionService implements SessionService {
    private get manager() { return CoreContainer.get("sessionManager"); }

    /** 进程内事件总线（内部行 eventBus）。 */
    private get eventBus(): SimpleEventBus { return CoreContainer.get("eventBus"); }

    listByProject(projectId: string): Promise<Result<Session[], AppError>> {
        return this.manager.listByProject(projectId);
    }

    listByParentSession(parentSessionId: string): Promise<Result<Session[], AppError>> {
        return this.manager.listByParentSession(parentSessionId);
    }

    get(id: string): Promise<Result<Session, AppError>> {
        return this.manager.get(id);
    }

    async create(projectId: string, options?: {title?: string | null; autoTitlePrefix?: string}): Promise<Result<Session, AppError>> {
        const created = await this.manager.create(projectId, options);
        if (created.ok) {
            this.eventBus.publish(EVENT_SESSION_CREATE, { sessionId: created.value.id, projectId });
        }
        return created;
    }

    async rename(id: string, title: string): Promise<Result<Session, AppError>> {
        const renamed = await this.manager.rename(id, title);
        if (renamed.ok) {
            this.eventBus.publish(EVENT_SESSION_RENAME, { sessionId: renamed.value.id, projectId: renamed.value.projectId, title: renamed.value.title ?? "" });
        }
        return renamed;
    }

    async delete(ids: readonly string[]): Promise<Result<void, AppError>> {
        const deleted = await this.manager.delete(ids);
        if (deleted.ok) {
            this.eventBus.publish(EVENT_SESSION_DELETE, { sessions: deleted.value });
        }
        return deleted.map(() => undefined);
    }

    async copy(id: string): Promise<Result<Session, AppError>> {
        const copied = await this.manager.copy(id);
        if (copied.ok) {
            this.eventBus.publish(EVENT_SESSION_COPY, { sessionId: copied.value.id, projectId: copied.value.projectId, sourceSessionId: id });
        }
        return copied;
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

    setSessionAgentConfig(id: string, config: SessionAgentConfig): Promise<Result<SessionAgentConfig, AppError>> {
        return this.manager.setSessionAgentConfig(id, config);
    }
}
