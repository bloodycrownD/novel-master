/**
 * Step 6 屏幕接线的单元级补充测试（T-U9 双屏句柄分发 + 停止入口）：
 * - 同一会话两个 webview 句柄（主会话屏 + 同会话的第二个可见屏实例）：
 *   流式推送只达「最后 attach 的可见句柄」，控制类消息全句柄广播双达；
 * - 主会话（startRun 发起）+ 子会话（RUN_STARTED lazy 消费型单元）并行：
 *   事件按 sessionId 路由互不串扰，各屏句柄收各自的流式载荷；
 * - 多会话并行时逐个停止互不影响、全部停止后无残留（manager 无 active
 *   单元、agentActive refcount 归零）；stop→runRepository.cancelRun（R14 中止单源在核心）。
 */
import {beforeEach, afterEach, describe, expect, it, jest} from '@jest/globals';
import {SimpleEventBus, TOKEN_ESTIMATE_START_RATES} from '@novel-master/core/common';
import {
    EVENT_AGENT_RUN_FINISHED,
    EVENT_AGENT_RUN_STARTED,
    EVENT_AGENT_STREAM_TEXT_DELTA,
    EVENT_SUBAGENT_CHILD_SESSION_CREATED,
} from '@novel-master/core/model/events';
import {CoreServices} from '@novel-master/core/registry';
import {Container} from '@/lib/container';
import {SessionStreamUnitManager} from '@/lib/service/chat/impl/session-stream-unit-manager.service';
import {StreamTokenEstimator} from '@/lib/logic/chat/stream-token-estimator';
import type {SessionStreamWebviewHandle} from '@/lib/service/chat/port/session-stream-unit-manager.port';
import {UserInput} from '@novel-master/core/model/agent';

const mockRunAgentTurn = jest.fn(
    () => new Promise(() => undefined) as Promise<unknown>,
);

function buildHarness(): {
    manager: SessionStreamUnitManager;
    eventBus: SimpleEventBus;
    runRepository: {
        canAcceptRun: jest.Mock<() => boolean>;
        acceptRun: jest.Mock<(p: {sessionId: string}) => Set<string>>;
        isSessionRunActive: jest.Mock<(sessionId: string) => boolean>;
        cancelRun: jest.Mock<(sessionId: string) => Promise<void>>;
    };
} {
    const eventBus = new SimpleEventBus();
    // runRepository 假件（R14 run 单元服务收核心，manager 经它受理/写通/中止）：
    // 受理门禁放行；受理登记/中止摘除用在途集模拟 core 的 unregister 时序。
    const activeRuns = new Set<string>();
    const runRepository = {
        canAcceptRun: jest.fn(() => true),
        acceptRun: jest.fn((p: {sessionId: string}) => activeRuns.add(p.sessionId)),
        isSessionRunActive: jest.fn((sessionId: string) => activeRuns.has(sessionId)),
        hydrateRunStates: jest.fn(async () => ({interruptedRows: [], settledRows: []})),
        markRunStarted: jest.fn(),
        recordRunState: jest.fn(),
        writeThroughRunState: jest.fn(),
        flushRunState: jest.fn(),
        settleRunState: jest.fn(),
        forgetRunState: jest.fn(),
        cancelRun: jest.fn(async (sessionId: string) => {
            activeRuns.delete(sessionId);
        }),
        writeSessionFinalRate: jest.fn(),
    };
    // 对象装配拍板②：manager 依赖经登记行现取（构造注入退役）——逐行登记假件再建 manager。
    Container.register('eventBus', eventBus as never);
    Container.register('runRepository', runRepository as never);
    // 错误通道迁移后 sessions/projects 读口走 Result：queryById / getById（旧 get 已收敛）。
    Container.register('sessions', {queryById: async () => ({ok: true as const, value: {id: 's', title: '会话'}})} as never);
    Container.register('projects', {getById: async () => ({ok: true as const, value: {id: 'p', name: '项目'}})} as never);
    // 消息管线回源已统一走 queryByParams（旧 listBySessionTail/Page 两读口随核心消息口收敛退役）。
    Container.register('messages', {
        queryByParams: jest.fn(async () => ({ok: true as const, value: [] as unknown[]})),
    } as never);
    Container.register('agentTurn', {run: mockRunAgentTurn as never} as never);
    Container.register('notifications', {registerTapHandling: jest.fn(() => jest.fn()), navigateToChatTab: jest.fn(), startKeepAliveService: jest.fn(async () => undefined), stopKeepAliveService: jest.fn(async () => undefined), notifyRunFinished: jest.fn(async () => undefined)} as never);
    // 持久化段生产恒启用（构造参数整改：原 runStateService 开关哨兵随纯内存死分支删除，
    // 受理即走 runRepository.acceptRun 登记，stop 的在途判定链路成立；触达一律经 runRepository 假件）。
    Container.register('streamUnitTuning', {yieldQuantum: async () => undefined} as never);
    Container.register('tokenEstimatorFactory', {createForSession: () => StreamTokenEstimator.create(TOKEN_ESTIMATE_START_RATES)});
    const manager = new SessionStreamUnitManager();
    manager.markHydrated();
    return {manager, eventBus, runRepository};
}

/** 记录流式/控制消息的探针句柄。 */
function probeHandle(
    handleId: string,
    options?: {visible?: boolean},
): SessionStreamWebviewHandle & {
    streamPayloads: unknown[];
    controlMessages: unknown[];
} {
    const streamPayloads: unknown[] = [];
    const controlMessages: unknown[] = [];
    return {
        handleId,
        isVisible: () => options?.visible ?? true,
        onStreamPayload: payload => {
            streamPayloads.push(payload);
        },
        onControlMessage: message => {
            controlMessages.push(message);
        },
        streamPayloads,
        controlMessages,
    };
}

describe('T-U9: 双屏 webview 句柄分发 + 停止入口（Step 6）', () => {
    let h: ReturnType<typeof buildHarness>;

    beforeEach(() => {
        jest.useFakeTimers();
        CoreServices.get('agentActivityService').decrement();
        mockRunAgentTurn.mockClear();
        h = buildHarness();
    });

    afterEach(() => {
        h.manager.dispose();
        jest.useRealTimers();
        CoreServices.get('agentActivityService').decrement();
    });

    function startMainRun(): void {
        h.manager.startRun('s1', 'p1', new UserInput('hi'));
        h.eventBus.publish(EVENT_AGENT_RUN_STARTED, {
            sessionId: 's1',
            projectId: 'p1',
            runId: 'r1',
        });
    }

    it('同会话两句柄：流式只达最后 attach 的可见句柄，控制消息全句柄广播', async () => {
        startMainRun();
        const first = probeHandle('screen-a');
        const second = probeHandle('screen-b');
        h.manager.attachWebview('s1', first);
        h.manager.attachWebview('s1', second);

        h.eventBus.publish(EVENT_AGENT_STREAM_TEXT_DELTA, {
            sessionId: 's1',
            runId: 'r1',
            blockIndex: 0,
            text: '正文',
        });
        // 冲刷 ingress(32ms) + apply(64ms)：合并段以 stream-batch 推给流式目标句柄。
        jest.advanceTimersByTime(96);

        expect(first.streamPayloads).toHaveLength(0);
        expect(second.streamPayloads).toHaveLength(1);
        expect(second.streamPayloads[0]).toMatchObject({type: 'stream-batch'});

        // 摘除最后 attach 的句柄后，流式回落到前一可见句柄。
        h.manager.detachWebview('s1', 'screen-b');
        h.eventBus.publish(EVENT_AGENT_STREAM_TEXT_DELTA, {
            sessionId: 's1',
            runId: 'r1',
            blockIndex: 0,
            text: '续写',
        });
        jest.advanceTimersByTime(96);
        expect(first.streamPayloads).toHaveLength(1);
        expect(second.streamPayloads).toHaveLength(1);

        // 控制消息对当前 attach 的全句柄广播；reset 带被清掉的 streamIds，
        // 并在下一拍触发 force-snapshot。screen-b 已摘除，不再收到。
        const streamingId = h.manager.snapshot('s1')?.streamRows[0]?.streamId;
        h.manager.requestStreamReset('s1');
        expect(first.controlMessages).toEqual([
            {type: 'reset-stream', streamIds: [streamingId]},
        ]);
        jest.advanceTimersByTime(0);
        expect(first.controlMessages).toEqual([
            {type: 'reset-stream', streamIds: [streamingId]},
            {type: 'force-snapshot'},
        ]);
        expect(second.controlMessages).toEqual([]);
        // clearStreamProjection 生效：快照里不再有流式行（旧 partial 不复活）
        expect(h.manager.snapshot('s1')?.streamRows).toEqual([]);
    });

    it('主会话 + 子会话（消费型单元）双屏并行：流式各达各屏、pending 链接跨屏可见', async () => {
        startMainRun();

        // 子会话 run（subagent child）以 child sessionId 发 RUN_STARTED：
        // manager lazy 建消费型单元——子会话屏订阅有投影。
        h.eventBus.publish(EVENT_SUBAGENT_CHILD_SESSION_CREATED, {
            parentSessionId: 's1',
            childSessionId: 's2',
            title: '任务一',
        });
        h.eventBus.publish(EVENT_AGENT_RUN_STARTED, {
            sessionId: 's2',
            projectId: 'p1',
            runId: 'child-run-1',
        });

        const mainScreen = probeHandle('main-screen');
        const subScreen = probeHandle('sub-screen');
        h.manager.attachWebview('s1', mainScreen);
        h.manager.attachWebview('s2', subScreen);

        // 父会话 pendingChildren 登记进投影（title 映射供任务卡可点性消费）。
        const mainView = h.manager.snapshot('s1');
        expect(mainView?.pendingChildren).toEqual(['s2']);
        expect(mainView?.pendingChildrenByTitle.get('任务一')).toBe('s2');

        // 两屏的流式按 sessionId 各达各屏，互不串扰。
        h.eventBus.publish(EVENT_AGENT_STREAM_TEXT_DELTA, {
            sessionId: 's1',
            runId: 'r1',
            blockIndex: 0,
            text: '主会话正文',
        });
        h.eventBus.publish(EVENT_AGENT_STREAM_TEXT_DELTA, {
            sessionId: 's2',
            runId: 'child-run-1',
            blockIndex: 0,
            text: '子会话正文',
        });
        jest.advanceTimersByTime(96);

        const mainBatches = mainScreen.streamPayloads.filter(
            p => (p as {type: string}).type === 'stream-batch',
        );
        const subBatches = subScreen.streamPayloads.filter(
            p => (p as {type: string}).type === 'stream-batch',
        );
        expect(mainBatches).toHaveLength(1);
        expect(subBatches).toHaveLength(1);
        expect(
            (mainBatches[0] as {segments: {kind: string; delta: string}[]}).segments,
        ).toEqual([{kind: 'text', delta: '主会话正文'}]);
        expect(
            (subBatches[0] as {segments: {kind: string; delta: string}[]}).segments,
        ).toEqual([{kind: 'text', delta: '子会话正文'}]);

        // 消费型单元不占 refcount：并行期间 refcount 只计发起方 run（=1）。
        expect(CoreServices.get('agentActivityService').isActive()).toBe(true);
    });

    it('多会话并行逐个停止互不影响；全部停止后无残留（stop→runRepository.cancelRun，R14 中止单源在核心）', () => {
        h.manager.dispose();
        h = buildHarness();

        h.manager.startRun('s1', 'p1', new UserInput('hi'));
        h.eventBus.publish(EVENT_AGENT_RUN_STARTED, {
            sessionId: 's1',
            projectId: 'p1',
            runId: 'r1',
        });
        h.manager.startRun('s3', 'p1', new UserInput('hi'));
        h.eventBus.publish(EVENT_AGENT_RUN_STARTED, {
            sessionId: 's3',
            projectId: 'p1',
            runId: 'r3',
        });

        expect(h.manager.activeSessionIds()).toEqual(['s1', 's3']);

        // 停止 s1（会话列表「停止生成」入口）：abort 只命中 s1，s3 不受影响。
        expect(h.manager.stop('s1')).toBe(true);
        expect(h.runRepository.cancelRun).toHaveBeenCalledWith('s1');
        expect(h.runRepository.cancelRun).toHaveBeenCalledTimes(1);
        // 停止后 core 发 FINISHED 收尾（事件路径）——s1 单元 settled、出活跃集。
        h.eventBus.publish(EVENT_AGENT_RUN_FINISHED, {
            sessionId: 's1',
            projectId: 'p1',
            runId: 'r1',
            stopReason: 'end_turn',
        } as never);
        expect(h.manager.hasActiveRun('s1')).toBe(false);
        expect(h.manager.hasActiveRun('s3')).toBe(true);

        // 全部停止后：无 active 单元、refcount 归零。
        h.manager.stop('s3');
        h.eventBus.publish(EVENT_AGENT_RUN_FINISHED, {
            sessionId: 's3',
            projectId: 'p1',
            runId: 'r3',
            stopReason: 'end_turn',
        } as never);
        expect(h.manager.activeSessionIds()).toEqual([]);
        expect(CoreServices.get('agentActivityService').isActive()).toBe(false);

        // 无在途 run 的会话 stop 返回 false（不误触）。
        expect(h.manager.stop('s1')).toBe(false);
    });
});

/**
 * Step 8 / T-SP19：中断 partial 的单元侧投影与 rollback 清理。
 *
 * interrupted 水合单元把有序块 `partialBlocks` 投影成唯一一条
 * `status='finished'` 的流式行（spec §2.1.2 规则 3）；rollback/fork 走
 * `requestStreamReset` → `clearStreamProjection` 后该行必须消失，并由下一拍
 * force-snapshot 让宿主按「已清空」的投影重发快照（partial 不复活）。
 */
describe('T-SP19: 中断 partial 投影与 requestStreamReset', () => {
    let h: ReturnType<typeof buildHarness>;

    beforeEach(() => {
        jest.useFakeTimers();
        CoreServices.get('agentActivityService').decrement();
        h = buildHarness();
    });

    afterEach(() => {
        h.manager.dispose();
        jest.useRealTimers();
        CoreServices.get('agentActivityService').decrement();
    });

    it('interrupted partial → 唯一 finished 流式行；reset 后清空并补发 force-snapshot', () => {
        const unit = h.manager.adoptInterruptedUnit('s1', 'p1');
        expect(
            unit.hydrateFromRunState({
                runId: 'r-old',
                startedAtMs: 1_000,
                settledAtMs: 4_000,
                metrics: {
                    textChars: 4,
                    thinkingChars: 4,
                    completionTokens: 1,
                    tokenSource: 'heuristic',
                },
                partialBlocks: [
                    {type: 'thinking', text: '半截思考'},
                    {type: 'text', text: '半截正文'},
                ],
                pendingChildren: [],
            }),
        ).toBe(true);

        const interruptedId = 'st:s1:interrupted:4000';
        expect(h.manager.snapshot('s1')?.streamRows).toEqual([
            {
                streamId: interruptedId,
                status: 'finished',
                blocks: [
                    {type: 'thinking', text: '半截思考'},
                    {type: 'text', text: '半截正文'},
                ],
                messageId: null,
            },
        ]);

        const screen = probeHandle('screen');
        h.manager.attachWebview('s1', screen);

        // rollback/fork：先清单元投影，再广播 reset-stream（streamId 原样透传）。
        h.manager.requestStreamReset('s1');
        expect(screen.controlMessages).toEqual([
            {type: 'reset-stream', streamIds: [interruptedId]},
        ]);
        expect(h.manager.snapshot('s1')?.streamRows).toEqual([]);

        // 下一拍 force-snapshot：宿主按清空后的投影重发快照，partial 行不复活。
        jest.advanceTimersByTime(0);
        expect(screen.controlMessages).toEqual([
            {type: 'reset-stream', streamIds: [interruptedId]},
            {type: 'force-snapshot'},
        ]);
        expect(h.manager.snapshot('s1')?.streamRows).toEqual([]);
    });
});
