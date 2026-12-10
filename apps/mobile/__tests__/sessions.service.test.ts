/**
 * T-M5（Step 10）：sessions.service.copy 的重复点击拦截——await 窗口内第二次
 * 调用被 pendingCopyIds 拦下返回 SESSION_COPYING，core 不收到第二个请求。
 * 另覆盖 service 的装配正确性：create 的 autoTitle 转发、remove 的删除流
 * （core 守卫 SESSION_BUSY 透传 + 集中清内存，T-C②③④⑤⑥ 断言自
 * session-lifecycle.manager.test.ts 随 §二⑤ 合并迁入）、stop 的 abort key、
 * activity 快照。
 */
import {beforeEach, describe, expect, it, jest} from '@jest/globals';
import {AppError} from '@novel-master/core/common';
import type {ChatSession} from '@novel-master/core/model/chat';
import type {SessionsServiceDeps} from '@/lib/service/chat/port/sessions.port';
import {createSessionRepository} from '@/lib/repository/session/impl/session.repository';

jest.mock('@/lib/manager/agent-finished-notification.manager', () => ({
    AgentFinishedNotification: {
        stopKeepAliveService: jest.fn(async () => undefined),
    },
}));

const {SessionsService} = require('@/lib/service/chat/impl/sessions.service');
const {SessionViewCache} = require('@/lib/logic/chat/chat-session-view-cache');
const {ChatComposerDraft} = require('@/lib/logic/chat/composer-draft');
const {AgentFinishedNotification} = require('@/lib/manager/agent-finished-notification.manager');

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
        create: jest.fn(async (_projectId: string, _options?: {title?: string | null; autoTitle?: boolean}) => ({ok: true as const, value: makeSession()})),
        rename: jest.fn(async () => ({ok: true as const, value: makeSession()})),
        delete: jest.fn(async () => ({ok: true as const, value: undefined})) as jest.Mock,
        copy: jest.fn(async () => ({ok: true as const, value: makeSession({id: 'copy-1', copyStatus: 'copying' as const, copySourceSessionId: 's1'})})) as jest.Mock,
        resumeCopies: jest.fn(async () => ({ok: true as const, value: undefined})),
        getComposerDraftJson: jest.fn(async () => ({ok: true as const, value: null})),
        setComposerDraftJson: jest.fn(async () => ({ok: true as const, value: true})),
    };
    const deps: SessionsServiceDeps = {
        // 真仓储工厂包 core 假件：delete→markDeleted 的适配形态与服务内实际消费面一致。
        sessionRepo: createSessionRepository({sessions: sessions as unknown as Parameters<typeof createSessionRepository>[0]['sessions']}),
        activeSessionIds: jest.fn((): readonly string[] => []),
        interruptedSessionIds: jest.fn((): ReadonlySet<string> => new Set()),
        hasActiveRun: jest.fn(() => false),
        subscribe: jest.fn(() => () => undefined),
        stop: jest.fn(() => true),
        sessions: sessions as unknown as SessionsServiceDeps['sessions'],
        notifications: AgentFinishedNotification as unknown as SessionsServiceDeps['notifications'],
        forgetSession: jest.fn(),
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
        const service = new SessionsService(deps);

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
        const service = new SessionsService(deps);

        await service.copy('s1');
        await service.copy('s1');
        expect(sessions.copy).toHaveBeenCalledTimes(2);
    });

    it('core 返回 SESSION_COPYING（来源已是占位）时原样透传', async () => {
        const {deps, sessions} = makeDeps();
        sessions.copy.mockImplementation(async () => ({ok: false as const, error: Object.assign(new Error('busy'), {key: 'SESSION_COPYING'})}));
        const service = new SessionsService(deps);

        const result = await service.copy('s1');
        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.error.key).toBe('SESSION_COPYING');
        }
    });
});

describe('sessions.service 装配', () => {
    it('create 转发 autoTitle，默认名起名由核心承接（R17）', async () => {
        const {deps, sessions} = makeDeps();
        const service = new SessionsService(deps);

        const created = await service.create('p1');
        expect(created.ok).toBe(true);
        // 起名去重编号收进核心（DefaultSessionManager）；「项目内现有标题取下一个
        // 默认名」的行为断言由核心侧测试承接，端上只验转发形态。
        expect(sessions.create).toHaveBeenCalledWith('p1', {autoTitle: true});
    });

    // T-C② 迁入（原 session-lifecycle.manager.test.ts）：忙碌预检随裁决 H 删除
    // （与 core session.manager 删除事务守卫重复），core 拒绝的 SESSION_BUSY 原样透传。
    it('markDeleted 返回忙碌（core 守卫拒绝）时原样透传，清内存链不跑', async () => {
        const {deps, sessions} = makeDeps();
        sessions.delete.mockImplementation(async () => ({ok: false as const, error: new AppError('SESSION_BUSY')}));
        const service = new SessionsService(deps);
        const result = await service.remove(['s1', 's2'], 'p1');

        expect(result.ok).toBe(false);
        expect((result as {error: AppError}).error.key).toBe('SESSION_BUSY');
        expect(deps.forgetSession).not.toHaveBeenCalled();
    });

    // T-C③ 迁入：markDeleted×1 + 每会话清理各一次，断言逐字保留。
    it('成功时 markDeleted 之后同步阶段即结束：清内存每个 id 被执行', async () => {
        const {deps, sessions} = makeDeps();
        const service = new SessionsService(deps);
        const ids = ['s1', 's2'];

        const removed = await service.remove(ids, 'p1');
        expect(removed).toEqual({ok: true, value: undefined});
        expect(sessions.delete).toHaveBeenCalledTimes(1);
        expect(sessions.delete.mock.calls[0]).toEqual([ids]);
        expect(deps.forgetSession).toHaveBeenCalledTimes(2);
        expect(deps.forgetSession).toHaveBeenNthCalledWith(1, 's1');
        expect(deps.forgetSession).toHaveBeenNthCalledWith(2, 's2');
    });

    // T-C④ 迁入：清内存抛错只记日志，不冒泡。
    it('清内存抛错（forgetSession 注入口异常）不冒泡', async () => {
        const {deps} = makeDeps();
        (deps.forgetSession as jest.Mock).mockImplementation(() => {
            throw new Error('boom');
        });
        const service = new SessionsService(deps);
        const result = await service.remove(['s1', 's2'], 'p1');
        expect(result.ok).toBe(true);
        await new Promise(resolve => setTimeout(resolve, 0));
    });

    // T-C⑤ 迁入：remove 的集中清内存逐动作断言（流单元、视图缓存、草稿内存 + 持久层、保活）。
    it('remove 依次清流单元、会话视图缓存、输入草稿（内存 + 持久层）、保活服务', async () => {
        const {deps} = makeDeps();
        const projectId = 'p1';
        const sessionId = 's1';
        SessionViewCache.set(SessionViewCache.key(projectId, sessionId), {messages: [], hasMoreMessages: false});
        ChatComposerDraft.writeState(sessionId, ChatComposerDraft.buildDraft('草稿', [], undefined));
        const service = new SessionsService(deps);

        const removed = await service.remove([sessionId], projectId);
        expect(removed.ok).toBe(true);
        expect(deps.forgetSession).toHaveBeenCalledTimes(1);
        expect(deps.forgetSession).toHaveBeenCalledWith(sessionId);
        expect(SessionViewCache.get(SessionViewCache.key(projectId, sessionId))).toBeUndefined();
        expect(ChatComposerDraft.readState(sessionId).text).toBe('');
        expect(deps.sessions.setComposerDraftJson).toHaveBeenCalledWith(sessionId, null);
        expect(AgentFinishedNotification.stopKeepAliveService).toHaveBeenCalledWith(sessionId);
    });

    // T-C⑥ 迁入：视图缓存只清目标会话。
    it('remove 只清目标会话，同项目其它会话不受影响', async () => {
        const projectId = 'p1';
        SessionViewCache.set(SessionViewCache.key(projectId, 's1'), {messages: [], hasMoreMessages: false});
        SessionViewCache.set(SessionViewCache.key(projectId, 's2'), {messages: [], hasMoreMessages: false});
        const {deps} = makeDeps();
        const service = new SessionsService(deps);

        const removed = await service.remove(['s1'], projectId);
        expect(removed.ok).toBe(true);
        expect(SessionViewCache.get(SessionViewCache.key(projectId, 's1'))).toBeUndefined();
        expect(SessionViewCache.get(SessionViewCache.key(projectId, 's2'))).toBeDefined();
    });

    it('stop 直收 sessionId 交给注入口（R14 键拼装收核心）', () => {
        const {deps} = makeDeps();
        const service = new SessionsService(deps);

        const stopped = service.stop('s1');
        expect(stopped.ok).toBe(true);
        // 原断言（键拼装 `agent:<id>`）随 R14 移入核心 agent-abort-registry（键空间不变，
        // packages/core internal/domain/component/abort/agent-abort-registry.ts:86）；
        // 端上守卫改钉「sessionId 原样透传注入口」，不在此重复拼装。
        expect(deps.stop).toHaveBeenCalledWith('s1');
    });

    it('activity 返回注入源当刻的快照', () => {
        const {deps} = makeDeps();
        (deps.activeSessionIds as jest.Mock).mockReturnValue(['s1']);
        (deps.interruptedSessionIds as jest.Mock).mockReturnValue(new Set(['s2']));
        const service = new SessionsService(deps);

        const activity = service.activity();
        expect([...activity.activeIds]).toEqual(['s1']);
        expect([...activity.interruptedIds]).toEqual(['s2']);
        expect(typeof activity.subscribe).toBe('function');
    });
});
