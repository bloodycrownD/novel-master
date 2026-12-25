/**
 * 会话在手机端的服务：直接实现核心包的会话端口并薄转发，外加只有手机端才做的两件事——
 * 复制的在途拦截、会话的运行状态（停止 / 是否在生成 / 活动快照）。
 * 删除只标记：忙碌由核心包拒绝，标记成功后内存现场由流管理器订阅 SESSION:DELETE 收尾，这里不碰。
 *
 * @module api/session/session.service
 */
import {AppError, LogFactory, Result} from '@novel-master/core/common';
import type {Session} from '@novel-master/core/model/session';
import {CoreServices} from '@novel-master/core/registry';
import type {SessionService as CoreSessionPort} from '@novel-master/core/service/session';
import {Container} from '@/lib/container';
import {coreT} from '@/lib/utils/i18n/core';

const log = LogFactory.create('session.service');

type SessionCreateOptions = Parameters<CoreSessionPort['create']>[1];
type SessionUpdateChanges = Parameters<CoreSessionPort['updateByParams']>[0];
type SessionQueryParams = Parameters<CoreSessionPort['queryByParams']>[0];
type SessionDeleteParams = Parameters<CoreSessionPort['deleteByParams']>[0];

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

    queryByParams(params: SessionQueryParams): Promise<Result<Session[], AppError>> {
        return this.sessionCoreService.queryByParams(params);
    }

    queryById(id: string): Promise<Result<Session | null, AppError>> {
        return this.sessionCoreService.queryById(id);
    }

    /** 新建；调用方没给标题时用当前语言的「新会话」作前缀，编号去重由核心包按项目内现有命名决定。 */
    create(projectId: string, options?: SessionCreateOptions): Promise<Result<Session, AppError>> {
        return this.sessionCoreService.create(projectId, options ?? {autoTitlePrefix: coreT('label.chat.new_session')});
    }

    updateByParams(changes: SessionUpdateChanges): Promise<Result<Session, AppError>> {
        return this.sessionCoreService.updateByParams(changes);
    }

    /** 只做标记，不清理数据；会话正在生成会返回 SESSION_BUSY。级联删除留给手动的数据清理。 */
    deleteByParams(params: SessionDeleteParams): Promise<Result<void, AppError>> {
        return this.sessionCoreService.deleteByParams(params);
    }

    /** 只落占位即返回；占位落库后由后台分批搬运，搬运失败只记日志。 */
    async copy(id: string): Promise<Result<Session, AppError>> {
        if (this.copyingIds.has(id)) {
            return Result.err(new AppError('SESSION_COPYING'));
        }
        this.copyingIds.add(id);
        try {
            return await this.sessionCoreService.copy(id);
        } finally {
            this.copyingIds.delete(id);
        }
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

}
