/**
 * T-M5（Step 10）：sessions.service.copy 的重复点击拦截——await 窗口内第二次
 * 调用被 pendingCopyIds 拦下返回 SESSION_COPYING，core 不收到第二个请求。
 * 另覆盖 service 的装配正确性：create 标题命名、remove 的活跃守卫接线、
 * stop 的 abort key、activity 快照。
 */
import {beforeEach, describe, expect, it, jest} from '@jest/globals';
import type {ChatSession} from '@novel-master/core/model/chat';
import type {SessionsServiceDeps} from '@/lib/service/chat/port/sessions.port';
import {createSessionRepository} from '@/lib/repository/session/impl/session.repository';

const {createSessionsService} = require('@/lib/service/chat/impl/sessions.service');

function makeSession(overrides: Partial<ChatSession> = {}): ChatSession {
    return {
        id: 's1',
        projectId: 'p1',
        title: null,
        parentSessionId: null,
        createdAtMs: 1,
        updatedAtMs: 2,
        deletedAtMs: null,
        copyStatus: null,
        copySourceSessionId: null,
        copySourceSeq: null,
        ...overrides,
    };
}

function makeDeps() {
    const sessions = {
        listByProject: jest.fn(async () => ({ok: true as const, value: [] as ChatSession[]})),
        create: jest.fn(async (_projectId: string, title?: string | null) => ({ok: true as const, value: makeSession({title: title ?? null})})),
        rename: jest.fn(async () => ({ok: true as const, value: makeSession()})),
        delete: jest.fn(async () => ({ok: true as const, value: undefined})),
        copy: jest.fn(async () => ({ok: true as const, value: makeSession({id: 'copy-1', copyStatus: 'copying' as const, copySourceSessionId: 's1'})})),
        resumeCopies: jest.fn(async () => ({ok: true as const, value: undefined})),
    };
    const deps: SessionsServiceDeps = {
        // 真仓储工厂包 core 假件：delete→markDeleted 的适配形态与服务内实际消费面一致。
        sessionRepo: createSessionRepository({sessions: sessions as unknown as Parameters<typeof createSessionRepository>[0]['sessions']}),
        activeSessionIds: jest.fn((): readonly string[] => []),
        interruptedSessionIds: jest.fn((): ReadonlySet<string> => new Set()),
        subscribe: jest.fn(() => () => undefined),
        stop: jest.fn(() => true),
        evict: jest.fn(),
    };
    return {deps, sessions};
}

beforeEach(() => {
    jest.clearAllMocks();
});

describe('sessions.service.copy 重复点击拦截（T-M5）', () => {
    it('await 窗口内第二次同 id 调用返回 SESSION_COPYING，core 只收到一个请求', async () => {
        const {deps, sessions} = makeDeps();
        // 让第一次 copy 挂在一个未决 promise 上，制造可重入的 await 窗口。
        let release!: () => void;
        sessions.copy.mockImplementationOnce(
            () =>
                new Promise(resolve => {
                    release = () => resolve({ok: true as const, value: makeSession({id: 'copy-1', copyStatus: 'copying' as const})});
                }),
        );
        const service = createSessionsService(deps);

        const first = service.copy('s1');
        const second = await service.copy('s1');
        expect(second.ok).toBe(false);
        if (!second.ok) {
            expect(second.error.key).toBe('SESSION_COPYING');
        }

        release();
        const firstResult = await first;
        expect(firstResult.ok).toBe(true);
        // 第二次点击没有穿透到 core：不产生第二个占位。
        expect(sessions.copy).toHaveBeenCalledTimes(1);
        expect(sessions.resumeCopies).toHaveBeenCalledTimes(1);
    });

    it('窗口结束后再次复制不受残留标记影响，core 正常受理', async () => {
        const {deps, sessions} = makeDeps();
        const service = createSessionsService(deps);

        await service.copy('s1');
        await service.copy('s1');
        expect(sessions.copy).toHaveBeenCalledTimes(2);
    });

    it('core 返回 SESSION_COPYING（来源已是占位）时原样透传', async () => {
        const {deps, sessions} = makeDeps();
        sessions.copy.mockImplementation(async () => ({ok: false as const, error: Object.assign(new Error('busy'), {key: 'SESSION_COPYING'})}));
        const service = createSessionsService(deps);

        const result = await service.copy('s1');
        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.error.key).toBe('SESSION_COPYING');
        }
    });
});

describe('sessions.service 装配', () => {
    it('create 用项目内现有标题取下一个默认名', async () => {
        const {deps, sessions} = makeDeps();
        sessions.listByProject.mockImplementation(async () => ({ok: true as const, value: [makeSession({title: '新会话1'}), makeSession({id: 's2', title: '新会话2'})]}));
        const service = createSessionsService(deps);

        const created = await service.create('p1');
        expect(created.ok).toBe(true);
        expect(sessions.create).toHaveBeenCalledWith('p1', '新会话3');
    });

    it('remove 命中活跃集合时返回 SESSION_BUSY 且不触达 core 删除', async () => {
        const {deps, sessions} = makeDeps();
        (deps.activeSessionIds as jest.Mock).mockReturnValue(['s2']);
        const service = createSessionsService(deps);

        const removed = await service.remove(['s1', 's2'], 'p1');
        expect(removed.ok).toBe(false);
        if (!removed.ok) {
            expect(removed.error.key).toBe('SESSION_BUSY');
            expect(JSON.stringify(removed.error.details)).toContain('s2');
        }
        expect(sessions.delete).not.toHaveBeenCalled();
    });

    it('remove 成功时每个 id 走 evict 清内存、projectId 随行', async () => {
        const {deps} = makeDeps();
        const service = createSessionsService(deps);

        const removed = await service.remove(['s1', 's2'], 'p1');
        expect(removed.ok).toBe(true);
        expect(deps.evict).toHaveBeenCalledTimes(2);
        expect(deps.evict).toHaveBeenNthCalledWith(1, 's1', 'p1');
        expect(deps.evict).toHaveBeenNthCalledWith(2, 's2', 'p1');
    });

    it('stop 按 ABORT_KEY.agent 组装 abort key 交给注入口', () => {
        const {deps} = makeDeps();
        const service = createSessionsService(deps);

        const stopped = service.stop('s1');
        expect(stopped.ok).toBe(true);
        expect(deps.stop).toHaveBeenCalledWith('agent:s1');
    });

    it('activity 返回注入源当刻的快照', () => {
        const {deps} = makeDeps();
        (deps.activeSessionIds as jest.Mock).mockReturnValue(['s1']);
        (deps.interruptedSessionIds as jest.Mock).mockReturnValue(new Set(['s2']));
        const service = createSessionsService(deps);

        const activity = service.activity();
        expect([...activity.activeIds]).toEqual(['s1']);
        expect([...activity.interruptedIds]).toEqual(['s2']);
        expect(typeof activity.subscribe).toBe('function');
    });
});
