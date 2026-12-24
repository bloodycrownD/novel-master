/**
 * 手机端会话服务（api/session/session.service）：核心包会话端口的薄转发 +
 * 手机端复制在途拦截、运行状态快照与清单变更通知。原 chatSessions 旧服务与
 * 删除清内存链已随单服务规范收进核心事件 / 会话流管理器，不在本服务。
 */
import {beforeEach, describe, expect, it, jest} from '@jest/globals';
import {AppError, SimpleEventBus} from '@novel-master/core/common';
import type { Session } from '@novel-master/core/model/session';
import {CoreServices} from '@novel-master/core/registry';
import {Container} from '@/lib/container';
import {SessionService} from '@/api/session/session.service';

function makeSession(overrides: Partial<Session> = {}): Session {
    return {
        id: 's1',
        projectId: 'p1',
        title: null,
        parentSessionId: null,
        createdAtMs: 1,
        updatedAtMs: 2,
        deletedAtMs: null,
        agentConfig: null,
        copyStatus: null,
        copySourceSessionId: null,
        copySourceSeq: null,
        ...overrides,
    };
}

function makeCoreSessions() {
    return {
        listByProject: jest.fn(async () => ({ok: true as const, value: [makeSession()]})),
        listByParentSession: jest.fn(async () => ({ok: true as const, value: [] as Session[]})),
        get: jest.fn(async () => ({ok: true as const, value: makeSession()})),
        create: jest.fn(async (_projectId: string, _options?: {title?: string | null; autoTitlePrefix?: string}) => ({ok: true as const, value: makeSession()})),
        rename: jest.fn(async () => ({ok: true as const, value: makeSession()})),
        deleteByParams: jest.fn(async (_params: {ids: readonly string[]}) => ({ok: true as const, value: undefined})) as jest.Mock,
        copy: jest.fn(async () => ({ok: true as const, value: makeSession({id: 'copy-1', copyStatus: 'copying' as const, copySourceSessionId: 's1'})})) as jest.Mock,
        resumeCopies: jest.fn(async () => ({ok: true as const, value: undefined})),
        pullSessionTemplate: jest.fn(async () => ({ok: true as const, value: undefined})),
        pushSessionTemplate: jest.fn(async () => ({ok: true as const, value: undefined})),
        getComposerDraftJson: jest.fn(async () => ({ok: true as const, value: null})),
        setComposerDraftJson: jest.fn(async () => ({ok: true as const, value: true})),
        getSessionAgentConfig: jest.fn(async () => ({ok: true as const, value: {agentId: null, modelId: null}})),
        setSessionAgentConfig: jest.fn(async () => ({ok: true as const, value: {agentId: null, modelId: null}})),
    };
}

function makeStreamUnits() {
    return {
        forgetSession: jest.fn(),
        stop: jest.fn(() => true),
        hasActiveRun: jest.fn(() => false),
        activeSessionIds: jest.fn((): readonly string[] => []),
        interruptedSessionIds: jest.fn((): ReadonlySet<string> => new Set()),
        subscribe: jest.fn(() => () => undefined),
    };
}

function makeHarness() {
    const coreSessions = makeCoreSessions();
    const streamUnits = makeStreamUnits();
    CoreServices.register('sessionRuntimeService', coreSessions as never);
    Container.register('eventBus', new SimpleEventBus() as never);
    Container.register('sessionStreamUnitManager', streamUnits as never);
    const service = new SessionService();
    return {coreSessions, streamUnits, service};
}

beforeEach(() => {
    jest.clearAllMocks();
});

describe('session.service.copy 重复点击拦截（T-M5）', () => {
    it('await 窗口内第二次同 id 调用返回 SESSION_COPYING，core 只收到一个请求', async () => {
        const {coreSessions, service} = makeHarness();
        // 让第一次 copy 挂在一个未决 promise 上，制造可重入的 await 窗口。
        let release!: () => void;
        coreSessions.copy.mockImplementationOnce(
            () =>
                new Promise(resolve => {
                    release = () => resolve({ok: true as const, value: makeSession({id: 'copy-1', copyStatus: 'copying' as const})});
                }),
        );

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
        expect(coreSessions.copy).toHaveBeenCalledTimes(1);
        expect(coreSessions.resumeCopies).toHaveBeenCalledTimes(1);
    });

    it('窗口结束后再次复制不受残留标记影响，core 正常受理', async () => {
        const {coreSessions, service} = makeHarness();

        await service.copy('s1');
        await service.copy('s1');
        expect(coreSessions.copy).toHaveBeenCalledTimes(2);
    });

    it('core 返回 SESSION_COPYING（来源已是占位）时原样透传', async () => {
        const {coreSessions, service} = makeHarness();
        coreSessions.copy.mockImplementation(async () => ({ok: false as const, error: new AppError('SESSION_COPYING')}));

        const result = await service.copy('s1');
        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.error.key).toBe('SESSION_COPYING');
        }
    });
});

describe('session.service 装配', () => {
    it('create 转发译文好的起名前缀 autoTitlePrefix，默认名起名由核心承接（R17）', async () => {
        const {coreSessions, service} = makeHarness();

        const created = await service.create('p1');
        expect(created.ok).toBe(true);
        // 起名去重编号收进核心（SessionManager）；「项目内现有标题取下一个
        // 默认名」的行为断言由核心侧测试承接，端上只验转发形态（测试里 coreT 被替成原样回显 key）。
        expect(coreSessions.create).toHaveBeenCalledWith('p1', {autoTitlePrefix: 'label.chat.new_session'});
    });

    it('deleteByParams 把整批 ids 原样交给 core；core 拒绝的 SESSION_BUSY 原样透传', async () => {
        const {coreSessions, service} = makeHarness();
        const removed = await service.deleteByParams({ids: ['s1', 's2']});
        expect(removed).toEqual({ok: true, value: undefined});
        expect(coreSessions.deleteByParams).toHaveBeenCalledWith({ids: ['s1', 's2']});

        coreSessions.deleteByParams.mockImplementation(async () => ({ok: false as const, error: new AppError('SESSION_BUSY')}));
        const result = await service.deleteByParams({ids: ['s1', 's2']});
        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.error.key).toBe('SESSION_BUSY');
        }
    });

    it('stop 直收 sessionId 交给注入口（R14 键拼装收核心）', () => {
        const {streamUnits, service} = makeHarness();

        const stopped = service.stop('s1');
        expect(stopped.ok).toBe(true);
        // 原断言（键拼装 `agent:<id>`）随 R14 移入核心 agent-abort-registry（键空间不变，
        // packages/core internal/domain/component/abort/agent-abort-registry.ts:86）；
        // 端上守卫改钉「sessionId 原样透传注入口」，不在此重复拼装。
        expect(streamUnits.stop).toHaveBeenCalledWith('s1');
    });

    it('activity 返回注入源当刻的快照', () => {
        const {streamUnits, service} = makeHarness();
        streamUnits.activeSessionIds.mockReturnValue(['s1']);
        streamUnits.interruptedSessionIds.mockReturnValue(new Set(['s2']));

        const activity = service.activity();
        expect([...activity.activeIds]).toEqual(['s1']);
        expect([...activity.interruptedIds]).toEqual(['s2']);
        expect(typeof activity.subscribe).toBe('function');
    });
});
