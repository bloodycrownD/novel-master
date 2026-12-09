/**
 * 会话管理的唯一出口（实现）：页面与 hooks 只调这里。
 * 删除走「忙碌守卫 → 标记 → 集中清内存（deps.evict）」，复制只落占位
 * （copy 内部随后触发 resumeCopies），忙碌与复制中靠错误码区分。
 * 端口与随迁类型见 `../port/sessions.port.ts`。
 */
import {ABORT_KEY} from '@novel-master/core/model/abort';
import {AppError, LogFactory, Result} from '@novel-master/core/common';
import {SessionDefaultTitle} from '../../../logic/chat/session-default-title';
import type {SessionsService as SessionsServicePort, SessionsServiceDeps} from '../port/sessions.port';

const log = LogFactory.create('sessions.service');

/** 复制请求的在途锁（进程级单例槽，跨工厂实例共享）：await 窗口内的重复点击直接拦下，不产生第二个占位。 */
const copyLocks = {pendingCopyIds: new Set<string>()};

// nm-style: keep-public — spec：service 是页面的唯一出口（接口+工厂形态）；内联会把
// repo / lifecycle 的装配搬进宿主 hook，破坏「页面 → service → manager → repository」分层。
// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
/** 会话侧的唯一出口；deps 由登记行注入（懒解析），service 不自己取 runtime。 */
export function createSessionsService(deps: SessionsServiceDeps): SessionsServicePort {
    return {
        list: projectId => deps.sessionRepo.listByProject(projectId),
        // nm-style: keep-public — 标题命名要读整个列表（SessionDefaultTitle 编号去重），
        // 内联进宿主等于让 hook 直调 core 会话口绕过 service。
        async create(projectId) {
            const list = await deps.sessionRepo.listByProject(projectId);
            if (!list.ok) {
                return Result.err(list.error);
            }
            const title = SessionDefaultTitle.next(list.value.map(session => session.title));
            return deps.sessionRepo.create(projectId, title);
        },
        rename: (id, title) => deps.sessionRepo.rename(id, title),
        // nm-style: keep-public — 删除流（忙碌守卫 → 标记 → 集中清内存）是 service 的私有编排；
        // 内联进宿主会让 hook 直接编排 manager 并自建清内存闭包，绕过分层。
        async remove(ids, projectId) {
            const busyId = ids.find(id => new Set(deps.activeSessionIds()).has(id));
            if (busyId != null) {
                return Result.err(new AppError('SESSION_BUSY', {id: busyId}));
            }
            const marked = await deps.sessionRepo.markDeleted(ids);
            if (!marked.ok) {
                return marked;
            }
            // 标记一提交会话对界面就不存在了：清内存不等，调用方立刻去刷新界面；
            // 清内存抛错只记日志（占位流不被内存清场阻断，同原 deleteFlow 口径）。
            try {
                for (const sessionId of ids) {
                    deps.evict(sessionId, projectId);
                }
            } catch (error) {
                log.warn('session evict failed', {error});
            }
            return Result.ok(undefined);
        },
        async copy(id) {
            if (copyLocks.pendingCopyIds.has(id)) {
                return Result.err(new AppError('SESSION_COPYING'));
            }
            copyLocks.pendingCopyIds.add(id);
            try {
                const copied = await deps.sessionRepo.copy(id);
                if (copied.ok) {
                    // 只落占位即返回；搬运由 resumeCopies 后台分批做，失败只记日志，
                    // 复制占位流不被后台搬运阻断。
                    deps.sessionRepo.resumeCopies()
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
        },
        stop: sessionId => {
            deps.stop(ABORT_KEY.agent(sessionId));
            return Result.ok(undefined);
        },
        activity: () => ({
            activeIds: new Set(deps.activeSessionIds()),
            interruptedIds: new Set(deps.interruptedSessionIds()),
            subscribe: deps.subscribe,
        }),
    };
}
