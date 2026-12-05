/**
 * 会话管理的唯一出口：页面与 hooks 只调这里。
 * 删除走「标记 + 后台清理」（SessionLifecycleManager.deleteFlow），复制只落占位
 * （startCopy 内部随后触发 resumeCopies），忙碌与复制中靠错误码区分。
 */
import {ABORT_KEY} from '@novel-master/core/abort';
import type {ChatSession, SessionService} from '@novel-master/core/chat';
import {AppError, Result} from '@novel-master/core/errors';
import {SessionLifecycleManager} from '@/lib/manager/session-lifecycle.manager';
import {RepositoryFactory} from '@/lib/repository/repository-factory';
import {SessionDefaultTitle} from '@/utils/session-default-title';

/** activity() 的一次快照：活跃（生成中）与中断集合，外加变更订阅口。 */
export type SessionsActivity = {
    activeIds: ReadonlySet<string>;
    interruptedIds: ReadonlySet<string>;
    subscribe: (listener: () => void) => () => void;
};

export type SessionsServiceDeps = {
    sessions: SessionService;
    /** 活跃 run 会话 id（manager.activeSessionIds）；删除守卫与「生成中」徽标的判活源。 */
    activeSessionIds: () => readonly string[];
    /** 中断态会话 id（manager.interruptedSessionIds）；「已中断」徽标的唯一判据。 */
    interruptedSessionIds: () => ReadonlySet<string>;
    /** manager 变更订阅：受理 / 收尾 / 替换均触发。 */
    subscribe: (listener: () => void) => () => void;
    /** 停止生成（manager.stop）；abort key 由 service 按 ABORT_KEY.agent 组装。 */
    stop: (key: string) => boolean;
    /** 删除标记成功后的集中清内存；projectId 由 remove 的调用方传入。 */
    evict: (sessionId: string, projectId: string) => void;
    /** 删除标记成功后安排 maintenance 的 purge-deleted 任务（runtime.conn 上的调度口）。 */
    schedulePurge: () => void;
};

export interface SessionsService {
    list(projectId: string): Promise<Result<ChatSession[], AppError>>;
    /** 新建会话：标题按项目内现有命名取下一个默认名。 */
    create(projectId: string): Promise<Result<ChatSession, AppError>>;
    rename(id: string, title: string): Promise<Result<ChatSession, AppError>>;
    /** 批量软删除：忙碌（本会话或整批中有生成中的）→ `SESSION_BUSY`（带会话 id）。 */
    remove(ids: readonly string[], projectId: string): Promise<Result<void, AppError>>;
    /** 异步复制：只落占位；来源忙 / 复制中 / 本地重复点击 → `SESSION_COPYING`。 */
    copy(id: string): Promise<Result<ChatSession, AppError>>;
    /** 停止生成：走单元的 abort 语义；run 已收尾时 abort 不中，不算失败。 */
    stop(sessionId: string): Result<void, AppError>;
    /** 运行态快照：列表徽标与禁用态的判活源，变更经 subscribe 通知。 */
    activity(): SessionsActivity;
}

/** 复制请求的在途锁（进程级单例槽，跨工厂实例共享）：await 窗口内的重复点击直接拦下，不产生第二个占位。 */
const copyLocks = {pendingCopyIds: new Set<string>()};

// nm-style: keep-public — spec：service 是页面的唯一出口（接口+工厂形态）；内联会把
// repo / lifecycle 的装配搬进宿主 hook，破坏「页面 → service → manager → repository」分层。
// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
/** 会话侧的唯一出口；deps 由装配方注入，service 不自己取 runtime。 */
export function createSessionsService(deps: SessionsServiceDeps): SessionsService {
    const repo = RepositoryFactory.session(deps.sessions);
    return {
        list: projectId => repo.listByProject(projectId),
        // nm-style: keep-public — 标题命名要读整个列表（SessionDefaultTitle 编号去重），
        // 内联进宿主等于让 hook 直调 core 会话口绕过 service。
        async create(projectId) {
            const list = await repo.listByProject(projectId);
            if (!list.ok) {
                return Result.err(list.error);
            }
            const title = SessionDefaultTitle.next(list.value.map(session => session.title));
            return repo.create(projectId, title);
        },
        rename: (id, title) => repo.rename(id, title),
        // nm-style: keep-public — deleteFlow 的 evict 与判活集合是 service 的私有装配；
        // 内联会让 hook 直接编排 manager 并自建清内存闭包，绕过分层。
        remove: (ids, projectId) =>
            SessionLifecycleManager.deleteFlow(repo, deps.schedulePurge, sessionId => deps.evict(sessionId, projectId), ids, new Set(deps.activeSessionIds())),
        async copy(id) {
            if (copyLocks.pendingCopyIds.has(id)) {
                return Result.err(new AppError('SESSION_COPYING'));
            }
            copyLocks.pendingCopyIds.add(id);
            try {
                return await SessionLifecycleManager.startCopy(repo, id);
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
