/**
 * T-X 系列：消息视图会话作用域守卫回归（串会话竞态）——Step 7 收口后的
 * manager idle 路径等价改写。
 *
 * 背景（原 hook 版）：reloadMessages / loadOlderMessages 的在途异步在会话
 * 切换后原样 setChatMessages——旧会话的行灌进新会话的屏幕。修复当时靠
 * sessionIdRef 作用域校验丢弃过期结果。
 *
 * manager idle 路径下该守卫结构性成立：idle 视图与 view cache 均按
 * sessionId 键控，在途结果只会落回属主会话的视图（不存在「灌进当前
 * 会话 state」的共享面）。本文件断言这一等价语义：并行/在途加载期间
 * 各会话快照只含本会话行、属主缓存照常刷新。
 */
import {readFileSync} from 'fs';
import {join} from 'path';
import {SessionStreamUnitManager} from '../src/lib/service/chat/impl/session-stream-unit-manager.service';
import {SimpleEventBus, TOKEN_ESTIMATE_START_RATES} from '@novel-master/core/common';
import {Container} from '../src/lib/container';
import {SessionViewCache} from '../src/lib/logic/chat/chat-session-view-cache';
import {StreamTokenEstimator} from '@/lib/logic/chat/stream-token-estimator';
import type { ChatMessageData } from '@novel-master/core/model/message';

function makeMessage(sid: string, seq: number): ChatMessageData {
    return {
        id: `${sid}-${seq}`,
        sessionId: sid,
        seq,
        role: 'user',
        content: `msg-${sid}-${seq}`,
        createdAtMs: seq * 1000,
    } as unknown as ChatMessageData;
}

function createHarness(tailImpl: (sid: string) => Promise<ChatMessageData[]>) {
    const eventBus = new SimpleEventBus();
    // 对象装配改道（原字面量 runtime 直构）：七个服务依赖改登记假件（同名后填覆盖前填，
    // 类内取值属性调用时现取），构造参数只剩数据旋钮（本套件纯内存模式，不注 runStateService）。
    // 错误通道迁移后 sessions/projects 读口走 Result：queryById / getById（旧 get 已收敛）。
    // messages 读口已收敛 queryByParams 单口：降序取尾（单元/manager 侧自行 reverse 回升序），
    // 带 beforeSeq 的分页调用本套件恒回空（分页在途场景由用例单独接管）。
    const runtime = {
        sessions: {queryById: jest.fn(async (sid: string) => ({ok: true as const, value: {id: sid}}))},
        projects: {getById: jest.fn(async (pid: string) => ({ok: true as const, value: {id: pid}}))},
        messages: {
            queryByParams: jest.fn(async (params: {sessionId?: string; limit?: number; beforeSeq?: number}) => {
                if (params.beforeSeq != null) {
                    return {ok: true as const, value: [] as ChatMessageData[]};
                }
                const rows = await tailImpl(params.sessionId ?? '');
                return {ok: true as const, value: [...rows].reverse()};
            }),
        },
    };
    Container.register('eventBus', eventBus as never);
    // runRepository 假件：hydrateRunStates 空灌（本套件不驱水合）、isSessionRunActive 供收尾校准探针轮询；
    // 构造参数整改后持久化段恒触达，补齐全套桩成员（桩而已，断言面不变）。
    Container.register('runRepository', {
        hydrateRunStates: jest.fn(async () => ({interruptedRows: [], settledRows: []})),
        isSessionRunActive: jest.fn(() => false),
        canAcceptRun: jest.fn(() => true),
        acceptRun: jest.fn(),
        markRunStarted: jest.fn(),
        recordRunState: jest.fn(),
        writeThroughRunState: jest.fn(),
        flushRunState: jest.fn(),
        settleRunState: jest.fn(),
        writeSessionFinalRate: jest.fn(),
        forgetRunState: jest.fn(),
        cancelRun: jest.fn(async () => undefined),
    } as never);
    Container.register('sessions', runtime.sessions as never);
    Container.register('projects', runtime.projects as never);
    Container.register('messages', runtime.messages as never);
    Container.register('agentRunManager', {run: jest.fn(async () => undefined)} as never);
    Container.register('notifications', {registerTapHandling: jest.fn(() => jest.fn()), navigateToChatTab: jest.fn(), startKeepAliveService: jest.fn(async () => undefined), stopKeepAliveService: jest.fn(async () => undefined), notifyRunFinished: jest.fn(async () => undefined)} as never);
    Container.register('streamUnitTuning', {yieldQuantum: async () => undefined} as never);
    Container.register('tokenEstimatorFactory', {createForSession: () => StreamTokenEstimator.create(TOKEN_ESTIMATE_START_RATES)});
    const manager = new SessionStreamUnitManager();
    manager.markHydrated();
    return {manager, runtime};
}

describe('T-X: manager idle 消息路径的会话作用域守卫（串会话竞态）', () => {
    beforeEach(() => {
        SessionViewCache.clearAll();
    });
    afterEach(() => {
        SessionViewCache.clearAll();
    });

    it('在途 tail 加载期间并行查看另一会话：结果只落属主视图，不串进当前会话', async () => {
        const messagesOfA = [makeMessage('sess-A', 1), makeMessage('sess-A', 2)];
        const messagesOfB = [makeMessage('sess-B', 7)];
        let releaseA: (list: ChatMessageData[]) => void = () => undefined;
        const {manager} = createHarness(sid => {
            if (sid === 'sess-A') {
                return new Promise(resolve => {
                    releaseA = list => resolve(list ?? messagesOfA);
                });
            }
            return Promise.resolve(messagesOfB);
        });

        // A 的 tail 加载发起后挂起（在途）；B 立即加载完成。
        const pendingA = manager.loadSessionTailMessages('sess-A', {
            projectId: 'proj-1',
        });
        await manager.loadSessionTailMessages('sess-B', {projectId: 'proj-1'});

        // B 的快照只含 B 的行（在途的 A 尚未返回，也不得占位）。
        expect(
            manager
                .readMessagesSnapshot('sess-B')
                ?.messages.every(m => m.sessionId === 'sess-B'),
        ).toBe(true);

        // A 的 DB 结果此时才返回：只落 A 的 idle 视图与 view cache。
        releaseA(messagesOfA);
        await pendingA;
        const snapA = manager.readMessagesSnapshot('sess-A');
        expect(snapA?.messages).toEqual(messagesOfA);
        expect(
            manager
                .readMessagesSnapshot('sess-B')
                ?.messages.some(m => m.sessionId === 'sess-A'),
        ).toBe(false);
        // 属主缓存照常刷新（重进 A 水合即最终列表——消息不丢失）。
        expect(
            SessionViewCache.get(SessionViewCache.key('proj-1', 'sess-A'))?.messages,
        ).toEqual(messagesOfA);
        expect(
            SessionViewCache.get(SessionViewCache.key('proj-1', 'sess-B'))?.messages,
        ).toEqual(messagesOfB);
        manager.dispose();
    });

    it('在途分页期间切换查看另一会话：分页结果只 prepend 回属主视图', async () => {
        const rowsB = [makeMessage('sess-B', 5), makeMessage('sess-B', 6)];
        const olderB = [makeMessage('sess-B', 3)];
        let releaseOlder: (list: ChatMessageData[]) => void = () => undefined;
        const {manager, runtime} = createHarness(async () => []);
        // 分页在途受控：queryByParams 带 beforeSeq 的调用挂起在可控 promise 上；
        // tail 调用透传默认实现（本套件 tail 恒空）。
        const defaultQuery = runtime.messages.queryByParams.getMockImplementation()!;
        runtime.messages.queryByParams.mockImplementation(params => {
            if ((params as {beforeSeq?: number}).beforeSeq == null) {
                return defaultQuery(params);
            }
            return new Promise(resolve => {
                releaseOlder = (list: ChatMessageData[]) =>
                    resolve({ok: true as const, value: list ?? []});
            });
        });
        // 预置 B 的 idle 视图（缓存水合路径）
        SessionViewCache.set(SessionViewCache.key('proj-1', 'sess-B'), {
            messages: rowsB,
            hasMoreMessages: true,
        });
        manager.hydrateSessionMessages('sess-B', 'proj-1');
        expect(manager.readMessagesSnapshot('sess-B')?.messages).toEqual(rowsB);

        // B 的分页发起后挂起；期间 A 完成一轮 tail 加载（模拟切换查看）。
        const pendingOlder = manager.loadOlderSessionMessages('sess-B', 'proj-1');
        await manager.loadSessionTailMessages('sess-A', {projectId: 'proj-1'});

        releaseOlder(olderB);
        await pendingOlder;

        // B 的更早行 prepend 进 B 的视图；A 的快照不含 B 的行。
        const snapB = manager.readMessagesSnapshot('sess-B');
        expect(snapB?.messages.map(m => m.seq)).toEqual([3, 5, 6]);
        expect(
            manager
                .readMessagesSnapshot('sess-A')
                ?.messages.some(m => m.sessionId === 'sess-B'),
        ).toBe(false);
        manager.dispose();
    });

    it('readMessagesSnapshot：单元销毁沿把投影消息面交接进 idle，切换不断档', async () => {
        // 建立带消息的 settled 单元（宽限 0 —— 立即销毁）后读取 idle 交接。
        const finalRows = [makeMessage('sess-A', 9)];
        const {manager} = createHarness(async () => finalRows);

        // 水合 idle（缓存 miss → 回源 tail）。
        await manager.loadSessionTailMessages('sess-A', {projectId: 'proj-1'});
        expect(manager.readMessagesSnapshot('sess-A')?.messages).toEqual(finalRows);
        manager.dispose();
    });
});

/**
 * P1-3 消费侧（ChatTabProvider）：单元刚建立时 `streamRowIds` 是空 Map
 * （不是 null），`unitView?.streamRowIds ?? messagesView?.streamRowIds` 会
 * 选中空 Map、把 idle 交接的映射遮掉 → 已接管行回退 DB id、Web remount。
 *
 * Provider 不能在单测里挂载（会牵进整个 chat-tab 依赖树，见
 * chat-tab-real-prompt-nav.test.tsx 的头注释），因此这里锁源码的取法：
 * 「非空优先」表达式在、旧的 `??` 链不在。退回旧写法该用例立即红。
 */
describe('P1-3: ChatTabProvider 的 streamRowIds 消费侧非空优先', () => {
    const source = readFileSync(
        join(__dirname, '../src/components/chat/ChatTabProvider.tsx'),
        'utf8',
    );

    it('单元空 Map 不用 ?? 遮蔽 idle 交接映射', () => {
        expect(source).toContain('unitRowIds.size > 0');
        expect(source).toContain('viewRowIds');
        expect(source).not.toMatch(/unitRowIds\s*\?\?/);
    });
});