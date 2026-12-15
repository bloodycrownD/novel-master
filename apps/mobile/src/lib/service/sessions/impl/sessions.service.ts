/**
 * 会话服务的实现：侧边栏的唯一出口——页面与 hooks 只调这里。
 * 删除只标记：忙碌由 core 删除守卫拒绝（`SESSION_BUSY` 原样透传，带会话 id）；标记成功后
 * core 发 SESSION:DELETE，内存现场的收尾在流管理器的订阅里做，这里不碰。
 * 复制只落占位（随后后台分批搬运），忙碌与复制中靠错误码区分。
 * 端口与随迁类型见 `../port/sessions.port.ts`。
 */
import {AppError, LogFactory, Result} from '@novel-master/core/common';
import type {Session} from '@novel-master/core/model/session';
import {EVENT_SESSION_COPY, EVENT_SESSION_CREATE, EVENT_SESSION_DELETE, EVENT_SESSION_RENAME} from '@novel-master/core/model/events';
import {Container} from '@/lib/container';
import {coreT} from '@/lib/utils/i18n/core';
import type {EventSubscription} from '@novel-master/core/common';
import type {SessionsActivity, SessionsService as SessionsServicePort} from '../port/sessions.port';

const log = LogFactory.create('sessions.service');

// nm-style: keep-public — spec：service 是页面的唯一出口（接口+类形态）；内联会把
// repo / 清内存现场的装配搬进宿主 hook，破坏「页面 → service → manager → repository」分层。
// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
/** 侧边栏的唯一出口：页面与 hooks 只调这里。 */
export class SessionsService implements SessionsServicePort {
    // 依赖全部取值属性：sessionRepository 走登记行，会话流管理走条目 sessionStreamUnitManager，调用时才查登记表。
    private get sessionRepository() {
        return Container.get('sessionRepository');
    }
    private get sessionStreamUnitManager() {
        return Container.get('sessionStreamUnitManager');
    }

    /** 复制在途的会话 id：await 窗口内的重复点击直接拦下，不产生第二个占位。 */
    private readonly copyingIds = new Set<string>();

    /** 关心「会话清单变了」的监听者；第一个监听者进来时才去订 core 的事件。 */
    private readonly changeListeners = new Set<() => void>();
    private changeSubscriptions: EventSubscription[] | null = null;

    list(projectId: string) {
        return this.sessionRepository.listByProject(projectId);
    }

    // 默认名起名去重编号收在核心（spec §二 R17），这里按当前语言取译文作前缀传入。
    create(projectId: string) {
        return this.sessionRepository.create(projectId, {autoTitlePrefix: coreT("label.chat.new_session")});
    }

    rename(id: string, title: string) {
        return this.sessionRepository.rename(id, title);
    }

    // 只标记；内存现场由流管理器订 SESSION:DELETE 收尾。
    remove(ids: readonly string[]) {
        return this.sessionRepository.markDeleted(ids);
    }

    // 只落占位即返回；搬运由 resumeCopies 后台分批做，失败只记日志，复制占位流不被后台搬运阻断。
    async copy(id: string): Promise<Result<Session, AppError>> {
        if (this.copyingIds.has(id)) {
            return Result.err(new AppError('SESSION_COPYING'));
        }
        this.copyingIds.add(id);
        try {
            const copied = await this.sessionRepository.copy(id);
            if (copied.ok) {
                this.resumeCopiesInBackground();
            }
            return copied;
        } finally {
            this.copyingIds.delete(id);
        }
    }

    stop(sessionId: string) {
        this.sessionStreamUnitManager.stop(sessionId);
        return Result.ok(undefined);
    }

    hasActiveRun(sessionId: string) {
        return this.sessionStreamUnitManager.hasActiveRun(sessionId);
    }

    activity(): SessionsActivity {
        return {
            activeIds: new Set(this.sessionStreamUnitManager.activeSessionIds()),
            interruptedIds: new Set(this.sessionStreamUnitManager.interruptedSessionIds()),
            subscribe: listener => this.sessionStreamUnitManager.subscribe(listener),
        };
    }

    /** 会话清单可能变了（新建、复制占位落库、删除、改名）时通知；返回退订函数。删除的内存现场收尾仍在流管理器里。 */
    subscribeChanges(listener: () => void): () => void {
        this.changeListeners.add(listener);
        this.changeSubscriptions ??= [
            EVENT_SESSION_CREATE,
            EVENT_SESSION_COPY,
            EVENT_SESSION_DELETE,
            EVENT_SESSION_RENAME,
        ].map((eventType) => Container.get('eventBus').subscribe(eventType, () => {
            for (const each of this.changeListeners) each();
        }));
        return () => {
            this.changeListeners.delete(listener);
        };
    }

    private resumeCopiesInBackground(): void {
        this.sessionRepository.resumeCopies().then(
            resumed => {
                if (!resumed.ok) {
                    log.warn('resume copies failed', {error: resumed.error});
                }
            },
            (error: unknown) => log.warn('resume copies failed', {error}),
        );
    }
}
