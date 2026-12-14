/**
 * 会话管理的唯一出口（实现）：页面与 hooks 只调这里。
 * 删除走「标记 → 集中清内存」：忙碌由 core 删除守卫拒绝（`SESSION_BUSY` 原样
 * 透传，带会话 id），复制只落占位（copy 内部随后触发 resumeCopies），忙碌与
 * 复制中靠错误码区分。端口与随迁类型见 `../port/sessions.port.ts`。
 */
import {AppError, LogFactory, Result} from '@novel-master/core/common';
import {Container} from '@/lib/container';
import {coreT} from '@/lib/utils/i18n/core';
import {SessionViewCache} from '@/lib/logic/chat/chat-session-view-cache';
import {ChatComposerDraft} from '@/lib/logic/chat/composer-draft';
import type {SessionsService as SessionsServicePort} from '../port/sessions.port';

const log = LogFactory.create('sessions.service');

/** 复制请求的在途锁（进程级单例槽，跨实例共享）：await 窗口内的重复点击直接拦下，不产生第二个占位。 */
const copyLocks = {pendingCopyIds: new Set<string>()};

// nm-style: keep-public — spec：service 是页面的唯一出口（接口+类形态）；内联会把
// repo / 清内存现场的装配搬进宿主 hook，破坏「页面 → service → manager → repository」分层。
// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
export class SessionsService implements SessionsServicePort {
    // 依赖全部取值属性：sessionRepository/sessions/notifications 走登记行，会话流管理走条目 sessionStreamUnitManager，调用时才查登记表。
    private get sessionRepository() {
        return Container.get('sessionRepository');
    }
    private get sessionStreamUnitManager() {
        return Container.get('sessionStreamUnitManager');
    }
    private get sessions() {
        return Container.get('sessions');
    }
    private get notifications() {
        return Container.get('notifications');
    }

    readonly list: SessionsServicePort['list'] = projectId => this.sessionRepository.listByProject(projectId);

    // nm-style: keep-public — 界面/hook 的唯一出口（界面禁触运行时，守卫规则十三）；默认名
    // 起名去重编号收进核心（spec §二 R17），这里按当前语言取译文作前缀传入。
    readonly create: SessionsServicePort['create'] = projectId => this.sessionRepository.create(projectId, {autoTitlePrefix: coreT("label.chat.new_session")});

    readonly rename: SessionsServicePort['rename'] = (id, title) => this.sessionRepository.rename(id, title);

    // nm-style: keep-public — 删除流（标记 → 集中清内存）是 service 的私有编排；
    // 内联进宿主会让 hook 直接编排仓储并自建清内存闭包，绕过分层。
    readonly remove: SessionsServicePort['remove'] = async (ids, projectId) => {
        const marked = await this.sessionRepository.markDeleted(ids);
        if (!marked.ok) {
            return marked;
        }
        // 标记一提交会话对界面就不存在了：清内存不等，调用方立刻去刷新界面；
        // 清内存抛错只记日志（占位流不被内存清场阻断）。忙碌由 core 删除守卫拒绝
        // （SESSION_BUSY 原样透传，detail 同携 {id}），端上不再做运行态预检（spec §3.1 B10）。
        try {
            for (const sessionId of ids) {
                this.sessionStreamUnitManager.forgetSession(sessionId);
                SessionViewCache.clear(SessionViewCache.key(projectId, sessionId));
                ChatComposerDraft.clear(sessionId, this.sessions);
                this.notifications.stopKeepAliveService(sessionId);
            }
        } catch (error) {
            log.warn('session evict failed', {error});
        }
        return Result.ok(undefined);
    };

    readonly copy: SessionsServicePort['copy'] = async id => {
        if (copyLocks.pendingCopyIds.has(id)) {
            return Result.err(new AppError('SESSION_COPYING'));
        }
        copyLocks.pendingCopyIds.add(id);
        try {
            const copied = await this.sessionRepository.copy(id);
            if (copied.ok) {
                // 只落占位即返回；搬运由 resumeCopies 后台分批做，失败只记日志，
                // 复制占位流不被后台搬运阻断。
                this.sessionRepository.resumeCopies()
                    .catch((error: unknown) => Result.err(error))
                    .then(resumed => {
                        if (!resumed.ok) {
                            log.warn('resume copies failed', {error: resumed.error});
                        }
                    });
            }
            return copied;
        } finally {
            copyLocks.pendingCopyIds.delete(id);
        }
    };

    readonly stop: SessionsServicePort['stop'] = sessionId => {
        // R14：中止收口核心——manager.stop 直接收 sessionId（key 拼装随泛化 registry 退役）。
        this.sessionStreamUnitManager.stop(sessionId);
        return Result.ok(undefined);
    };

    readonly hasActiveRun: SessionsServicePort['hasActiveRun'] = sessionId => this.sessionStreamUnitManager.hasActiveRun(sessionId);

    readonly activity: SessionsServicePort['activity'] = () => ({
        activeIds: new Set(this.sessionStreamUnitManager.activeSessionIds()),
        interruptedIds: new Set(this.sessionStreamUnitManager.interruptedSessionIds()),
        subscribe: listener => this.sessionStreamUnitManager.subscribe(listener),
    });
}
