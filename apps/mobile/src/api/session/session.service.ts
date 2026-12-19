/**
 * 会话在手机端的服务：直接实现核心包的会话端口并薄转发，外加只有手机端才做的三件事——
 * 复制的在途拦截与后台续做、会话的运行状态（停止 / 是否在生成 / 活动快照）、「清单可能变了」的通知。
 * 删除只标记：忙碌由核心包拒绝，标记成功后内存现场由流管理器订阅 SESSION:DELETE 收尾，这里不碰。
 *
 * @module api/session/session.service
 */
import {AppError, ChangeNotifier, LogFactory, Result} from '@novel-master/core/common';
import type {Session} from '@novel-master/core/model/session';
import {EVENT_SESSION_COPY, EVENT_SESSION_CREATE, EVENT_SESSION_DELETE, EVENT_SESSION_RENAME} from '@novel-master/core/model/events';
import {CoreServices} from '@novel-master/core/registry';
import type {SessionService as CoreSessionPort} from '@novel-master/core/service/session';
import {Container} from '@/lib/container';
import {coreT} from '@/lib/utils/i18n/core';

const log = LogFactory.create('session.service');

type SessionCreateOptions = Parameters<CoreSessionPort['create']>[1];
type SessionAgentConfig = Parameters<CoreSessionPort['setSessionAgentConfig']>[1];

/** 会话运行活动的快照：在生成和被打断的会话 id，以及运行状态变化的订阅。 */
export type SessionsActivity = {
    activeIds: ReadonlySet<string>;
    interruptedIds: ReadonlySet<string>;
    subscribe: (listener: () => void) => () => void;
};

export class SessionService implements CoreSessionPort {
    private get sessionCoreService(): CoreSessionPort {
        return CoreServices.get('sessionRuntimeService');
    }
    private get sessionStreamUnitManager() {
        return Container.get('sessionStreamUnitManager');
    }

    /** 复制在途的会话 id：await 窗口内的重复点击直接拦下，不产生第二个占位。 */
    private readonly copyingIds = new Set<string>();

    /** 清单可能变了的通知：第一个监听者进来时才挂核心包的事件总线。 */
    private readonly changes = new ChangeNotifier(Container.get('eventBus'), [EVENT_SESSION_CREATE, EVENT_SESSION_COPY, EVENT_SESSION_DELETE, EVENT_SESSION_RENAME]);

    listByProject(projectId: string): Promise<Result<Session[], AppError>> {
        return this.sessionCoreService.listByProject(projectId);
    }

    listByParentSession(parentSessionId: string): Promise<Result<Session[], AppError>> {
        return this.sessionCoreService.listByParentSession(parentSessionId);
    }

    get(id: string): Promise<Result<Session, AppError>> {
        return this.sessionCoreService.get(id);
    }

    /** 新建；调用方没给标题时用当前语言的「新会话」作前缀，编号去重由核心包按项目内现有命名决定。 */
    create(projectId: string, options?: SessionCreateOptions): Promise<Result<Session, AppError>> {
        return this.sessionCoreService.create(projectId, options ?? {autoTitlePrefix: coreT('label.chat.new_session')});
    }

    rename(id: string, title: string): Promise<Result<Session, AppError>> {
        return this.sessionCoreService.rename(id, title);
    }

    /** 只做标记，不清理数据；会话正在生成会返回 SESSION_BUSY。级联删除留给手动的数据清理。 */
    delete(ids: readonly string[]): Promise<Result<void, AppError>> {
        return this.sessionCoreService.delete(ids);
    }

    /** 只落占位即返回；占位落库后由后台分批搬运，搬运失败只记日志。 */
    async copy(id: string): Promise<Result<Session, AppError>> {
        if (this.copyingIds.has(id)) {
            return Result.err(new AppError('SESSION_COPYING'));
        }
        this.copyingIds.add(id);
        try {
            const copied = await this.sessionCoreService.copy(id);
            if (copied.ok) {
                this.sessionCoreService.resumeCopies().then(
                    resumed => {
                        if (!resumed.ok) {
                            log.warn('resume copies failed', {error: resumed.error});
                        }
                    },
                    (error: unknown) => log.warn('resume copies failed', {error}),
                );
            }
            return copied;
        } finally {
            this.copyingIds.delete(id);
        }
    }

    /** 续做或清理上次没做完的复制占位；只处理复制中的，不自动重试失败的。 */
    resumeCopies(): Promise<Result<void, AppError>> {
        return this.sessionCoreService.resumeCopies();
    }

    pullSessionTemplate(sessionId: string): Promise<Result<void, AppError>> {
        return this.sessionCoreService.pullSessionTemplate(sessionId);
    }

    pushSessionTemplate(sessionId: string): Promise<Result<void, AppError>> {
        return this.sessionCoreService.pushSessionTemplate(sessionId);
    }

    getComposerDraftJson(id: string): Promise<Result<string | null, AppError>> {
        return this.sessionCoreService.getComposerDraftJson(id);
    }

    setComposerDraftJson(id: string, draftJson: string | null): Promise<Result<boolean, AppError>> {
        return this.sessionCoreService.setComposerDraftJson(id, draftJson);
    }

    getSessionAgentConfig(id: string): Promise<Result<SessionAgentConfig, AppError>> {
        return this.sessionCoreService.getSessionAgentConfig(id);
    }

    setSessionAgentConfig(id: string, config: SessionAgentConfig): Promise<Result<SessionAgentConfig, AppError>> {
        return this.sessionCoreService.setSessionAgentConfig(id, config);
    }

    stop(sessionId: string): Result<void, AppError> {
        this.sessionStreamUnitManager.stop(sessionId);
        return Result.ok(undefined);
    }

    hasActiveRun(sessionId: string): boolean {
        return this.sessionStreamUnitManager.hasActiveRun(sessionId);
    }

    activity(): SessionsActivity {
        return {
            activeIds: new Set(this.sessionStreamUnitManager.activeSessionIds()),
            interruptedIds: new Set(this.sessionStreamUnitManager.interruptedSessionIds()),
            subscribe: listener => this.sessionStreamUnitManager.subscribe(listener),
        };
    }

    /** 会话清单可能变了（新建、复制占位落库、删除、改名）时通知，返回退订函数。 */
    subscribeChanges(listener: () => void): () => void {
        return this.changes.subscribe(listener);
    }
}
