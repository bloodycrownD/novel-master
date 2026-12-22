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
import type { SessionQueryParams, SessionUpdateChanges, SessionDeleteParams } from "@/internal/domain/model/session/session.js";
import { EVENT_SESSION_COPY, EVENT_SESSION_CREATE, EVENT_SESSION_DELETE, EVENT_SESSION_RENAME } from "@/api/model/events/event-types.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import type {SimpleEventBus} from "@/api/common/events/simple-event-bus.js";
import type { SessionService } from "../port/session.port.js";

const log = LogFactory.create("session.service");

/**
 * Session service facade; `create` copies project template into session VFS.
 */
export class DefaultSessionService implements SessionService {
    private get manager() { return CoreContainer.get("sessionManager"); }

    /** 进程内事件总线（内部行 eventBus）。 */
    private get eventBus(): SimpleEventBus { return CoreContainer.get("eventBus"); }

    queryByParams(params: SessionQueryParams): Promise<Result<Session[], AppError>> {
        return this.manager.queryByParams(params);
    }

    queryById(id: string): Promise<Result<Session | null, AppError>> {
        return this.manager.queryById(id);
    }

    async create(projectId: string, options?: {title?: string | null; autoTitlePrefix?: string}): Promise<Result<Session, AppError>> {
        const created = await this.manager.create(projectId, options);
        if (created.ok) {
            this.eventBus.publish(EVENT_SESSION_CREATE, { sessionId: created.value.id, projectId });
        }
        return created;
    }

    async updateByParams(changes: SessionUpdateChanges): Promise<Result<Session, AppError>> {
        const updated = await this.manager.updateByParams(changes);
        if (updated.ok && changes.title != null) {
            this.eventBus.publish(EVENT_SESSION_RENAME, { sessionId: updated.value.id, projectId: updated.value.projectId, title: updated.value.title ?? "" });
        }
        return updated;
    }

    async deleteByParams(params: SessionDeleteParams): Promise<Result<void, AppError>> {
        const deleted = await this.manager.deleteByParams(params);
        if (deleted.ok) {
            this.eventBus.publish(EVENT_SESSION_DELETE, { sessions: deleted.value });
        }
        return deleted.map(() => undefined);
    }

    /** 复制会话：落占位即返回；随后后台搬运这一个占位，搬运失败只记日志。 */
    async copy(id: string): Promise<Result<Session, AppError>> {
        const copied = await this.manager.copy(id);
        if (copied.ok) {
            this.eventBus.publish(EVENT_SESSION_COPY, { sessionId: copied.value.id, projectId: copied.value.projectId, sourceSessionId: id });
            void CoreContainer.get("sessionCopyOps").run(copied.value.id).then(
                (run) => {
                    if (!run.ok) {
                        log.warn("session copy failed", {error: run.error});
                    }
                },
                (error: unknown) => log.warn("session copy failed", {error}),
            );
        }
        return copied;
    }
}
