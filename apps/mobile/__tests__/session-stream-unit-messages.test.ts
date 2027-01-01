/**
 * 会话流式单元消息管线测试（Step 4：tail 加载/分页/step 级 reload/
 * view cache 写入/force 快照驱动）。
 *
 * mock 手法沿用 session-stream-unit-pipeline.test.ts 的 harness 形状
 * （SimpleEventBus + mock runtime + 注入 runAgentTurn），另加内存型
 * messages 仓库（读口已收敛 queryByParams 单口：降序取尾 limit 条、
 * 带 beforeSeq 时先滤掉 seq >= beforeSeq 的行再取尾）与视图缓存逐例清空。
 *
 * 覆盖：
 * - T-U5：单元消息隔离——两个并行会话各自单元的消息加载/缓存只含本会话行
 *   （T-X 等价断言：作用域守卫随单元化结构性消失，结果只落回自己家）；
 * - T-U5：后台收尾缓存刷新——会话 B 无 attach 时其 FINISHED 后 view cache
 *   仍被刷新，重进（非 force load）即最新（消息丢失回归）；
 * - hydrate 语义：缓存命中不回源 DB、miss 回源并写缓存；
 * - 分页：tail 40 + hasMore 探针 → 向上翻页补齐、缓存同步；
 * - step 级 reload：STEP_COMMITTED 冲刷 partial 后 force 回源，落库行进
 *   消息面与缓存；
 * - T-U6：subagent 长任务期间消息可见——child 活跃期间父单元的 force
 *   快照控制消息可被驱动（child-created 登记/父收尾清空自动广播 + 屏幕
 *   侧方法直调），消息面与流式 partial 照常可取；
 * - 回归：消息面引用稳定——无关会话事件不打穿消费方（webview memo）的
 *   引用比较，消息面真实变化时必须换新引用；
 * - T-H4（init-busy-yield Step 2）：idle tail 单查询多取——tail 一次取
 *   `页大小 + 1` 判定 hasMore（超页裁去最旧一行即升序首行）、不足一页
 *   原样、引用稳定保持；
 * - cr2-E-1：缓存水合的窗口化只发生在冷启动（消息面空）——翻到 N 页的
 *   转录被翻页写回缓存后，非 force 重进/切会话的水合必须整面收下，不得
 *   塌回一屏；idle 路径同款守卫。
 */
import {describe, expect, it, jest, beforeEach, afterEach} from '@jest/globals';
import {EVENT_AGENT_RUN_FINISHED, EVENT_AGENT_RUN_STARTED, EVENT_AGENT_STEP_COMMITTED, EVENT_AGENT_STREAM_TEXT_DELTA, EVENT_SUBAGENT_CHILD_SESSION_CREATED} from '@novel-master/core/model/events';
import {ABORT_KEY} from '@novel-master/core/model/abort';
import {AbortScopeFactory, SimpleEventBus, TOKEN_ESTIMATE_START_RATES} from '@novel-master/core/common';
import {CoreServices} from '@novel-master/core/registry';
import {SessionStreamUnitManager} from '@/lib/service/chat/impl/session-stream-unit-manager.service';
import {StreamTokenEstimator} from '@/lib/logic/chat/stream-token-estimator';
import {SESSION_STREAM_MESSAGES_PAGE_SIZE} from '@/lib/service/chat/impl/session-stream-unit';
import type {SessionStreamWebviewHandle} from '@/lib/service/chat/port/session-stream-unit-manager.port';
import {
    SESSION_VIEW_HYDRATE_WINDOW,
    SessionViewCache,
} from '@/lib/logic/chat/chat-session-view-cache';
import {AgentFinishedNotification} from '@/lib/manager/agent-finished-notification.manager'
import * as finishedNotification from '@/lib/manager/agent-finished-notification.manager';
import {Container} from '@/lib/container';
import type { ChatMessageData } from '@novel-master/core/model/message';
import type {SessionRunState, SessionRunStatus} from '@novel-master/core/model/session-run-state';
import type {SessionRunStateSettleInput} from '@novel-master/core/service/session-run-state';
import {UserInput} from '@novel-master/core/model/agent';

// R14：受理门禁/状态机/写通/水合真源收核心（session-run-unit.manager）——dist 直构
// 真管理器 + 真 agent abort registry（与生产装配同源，session-stream-unit-persist.test
// 同款 harness），runRepository 按 AgentTurnService 成员名做同参适配。
const {SessionRunUnitManager} = require('../../../packages/core/dist/internal/domain/manager/session-run-state/session-run-unit.manager.js') as {SessionRunUnitManager: new (deps: Record<string, unknown>) => {canAcceptRun(sessionId: string): boolean; acceptRun(input: {sessionId: string; projectId: string}): void; markRunStarted(sessionId: string): void; recordRunState(state: SessionRunState): void; writeThroughRunState(state: SessionRunState): void; flushRunState(sessionId: string): void; settleRunState(input: SessionRunStateSettleInput): void; forgetRunState(sessionId: string): void; hydrateRunStates(): Promise<unknown>; writeFinalRate(sessionId: string, payload: unknown): void}};
const {AbortRegistry: CoreAbortRegistry} = require('../../../packages/core/dist/internal/domain/component/abort/abort-registry.js') as {AbortRegistry: new () => unknown};
const {createAgentAbortRegistry} = require('../../../packages/core/dist/internal/domain/component/abort/agent-abort-registry.js') as {createAgentAbortRegistry: (deps: Record<string, unknown>) => {has(sessionId: string): boolean; abort(sessionId: string): void}};

/** 与单元实现同值的 ingress 合并窗口（32ms）。 */
const SESSION_STREAM_INGRESS_COALESCE_MS = 32;

/** 与单元实现同值的 apply 节拍（64ms）。 */
const SESSION_STREAM_APPLY_INTERVAL_MS = 64;

/** 与 manager 构造参数同形的 run 状态服务窄口（实现类型模块私有）。 */
interface TestRunStateStore {
    upsert(state: SessionRunState): Promise<void>;
    settle(input: SessionRunStateSettleInput): Promise<void>;
    listByStatuses(
        statuses: readonly SessionRunStatus[],
    ): Promise<SessionRunState[]>;
}

/** 时钟起点（fake timers 的 Date.now 从此起算）。 */
const CLOCK_START_MS = 1_000_000;

/** 等待内部 fire-and-forget reload（多层 async 链）落地所需的微任务轮数。 */
async function flushAsync(rounds = 10): Promise<void> {
    for (let i = 0; i < rounds; i += 1) {
        await Promise.resolve();
    }
}

/** 推过两段缓冲（32ms 合并 + 64ms apply）所需的全部时间。 */
function advanceStreamTimers(extraMs = 10): void {
    jest.advanceTimersByTime(
        SESSION_STREAM_INGRESS_COALESCE_MS +
            SESSION_STREAM_APPLY_INTERVAL_MS +
            extraMs,
    );
}

function makeMessage(
    sid: string,
    seq: number,
    role: 'user' | 'assistant' = 'user',
): ChatMessageData {
    return {
        id: `${sid}-${seq}`,
        sessionId: sid,
        seq,
        role,
        content: `msg-${sid}-${seq}`,
        createdAtMs: seq * 1000,
    } as unknown as ChatMessageData;
}

/**
 * 内存型消息仓库：db 按 sessionId 存 seq 升序全量行。
 * 读口已收敛为 queryByParams 单口（旧 listBySessionTail/Page 两读口退役）：
 * descending=true 按 seq 降序取尾 limit 条（单元侧自行 reverse 回升序）；
 * 带 beforeSeq 时先滤掉 seq >= beforeSeq 的行再取尾（分页口径）。
 */
function makeMessageStore(db: Map<string, ChatMessageData[]>) {
    return {
        // 错误通道迁移后读口返回 Result：{ok:true, value}（!ok 时单元沿 Result.err 接力）。
        queryByParams: jest.fn(
            async (
                params: {sessionId?: string; limit?: number; beforeSeq?: number},
            ): Promise<{ok: true; value: ChatMessageData[]}> => {
                const rows = [...(db.get(params.sessionId ?? '') ?? [])].sort((a, b) => b.seq - a.seq);
                const filtered =
                    params.beforeSeq == null
                        ? rows
                        : rows.filter(r => r.seq < (params.beforeSeq as number));
                return {ok: true as const, value: filtered.slice(0, params.limit ?? filtered.length)};
            },
        ),
    };
}

function createHarness(options?: {
    readonly settledGraceMs?: number;
    readonly runStateService?: TestRunStateStore;
}) {
    const eventBus = new SimpleEventBus();
    // R14：受理门禁/状态机真源在核心 SessionRunUnitManager（dist 直构，见文件头）；
    // 未注入持久层的用例给内存空 store（纯内存模式：核心无挂接即无写通行为）。
    const memoryStore: TestRunStateStore = {
        async upsert() {
            return;
        },
        async settle() {
            return;
        },
        async listByStatuses() {
            return [];
        },
    };
    const storeForCore = options?.runStateService ?? memoryStore;
    const sharedAbortRegistry = new CoreAbortRegistry();
    const agentAbortRegistry = createAgentAbortRegistry({registry: sharedAbortRegistry, key: ABORT_KEY.agent, fromController: (controller: AbortController) => AbortScopeFactory.fromController(controller)});
    // R14 后核心管理器零构造参数，持久层/门禁/速率读回改 CoreContainer 内部行现取：
    // 逐行登记假件（缺行会让收尾写速率抛错、跳过 refcount decrement——T-U5 的红点）。
    const registerInternalRow = (name: string, value: unknown): void => (CoreServices as unknown as {register(name: PropertyKey, value: unknown): void}).register(name, value);
    registerInternalRow('sessionRunStateService', {
        async upsert(state: unknown) {
            return storeForCore.upsert(state as never);
        },
        async listByStatuses(statuses: readonly string[]) {
            return storeForCore.listByStatuses(statuses);
        },
    });
    registerInternalRow('streamMetricsRepository', {
        query: async () => ({ok: true as const, value: null}),
        save: async () => ({ok: true as const, value: undefined}),
        clear: async () => ({ok: true as const, value: undefined}),
    });
    registerInternalRow('agentTurnService', {isSessionRunActive: (sessionId: string) => agentAbortRegistry.has(sessionId)});
    const coreRunUnit = new SessionRunUnitManager();
    const runRepository = {
        isSessionRunActive: (sessionId: string) => agentAbortRegistry.has(sessionId),
        cancelRun: async (sessionId: string) => {
            agentAbortRegistry.abort(sessionId);
            return {ok: true as const, value: undefined};
        },
        canAcceptRun: (sessionId: string) => coreRunUnit.canAcceptRun(sessionId),
        acceptRun: (input: {sessionId: string; projectId: string}) => coreRunUnit.acceptRun(input),
        markRunStarted: (sessionId: string) => coreRunUnit.markRunStarted(sessionId),
        recordRunState: (state: SessionRunState) => coreRunUnit.recordRunState(state),
        writeThroughRunState: (state: SessionRunState) => coreRunUnit.writeThroughRunState(state),
        flushRunState: (sessionId: string) => coreRunUnit.flushRunState(sessionId),
        settleRunState: (input: SessionRunStateSettleInput) => coreRunUnit.settleRunState(input),
        forgetRunState: (sessionId: string) => coreRunUnit.forgetRunState(sessionId),
        hydrateRunStates: () => coreRunUnit.hydrateRunStates(),
        writeSessionFinalRate: (sessionId: string, payload: unknown) => coreRunUnit.writeFinalRate(sessionId, payload),
    };
    const sessions = {
        // 错误通道迁移四期：sessions/projects 读口走 Result；读口名收敛为 queryById / getById。
        queryById: jest.fn(async (sessionId: string) => ({
            ok: true as const,
            value: {id: sessionId, title: `会话-${sessionId}`},
        })),
    };
    const projects = {
        getById: jest.fn(async (projectId: string) => ({
            ok: true as const,
            value: {id: projectId, name: `项目-${projectId}`},
        })),
    };
    const db = new Map<string, ChatMessageData[]>();
    const messages = makeMessageStore(db);
    const runAgentTurn = jest.fn(
        async (_runtime: unknown, _scope: unknown, _content: string) => undefined,
    );
    // 对象装配拍板②：manager 七依赖改类内取值属性经登记表现取——套件走真登记表，
    // 逐名 Container.register 盖同名（构造 params 只剩 settledGraceMs / runStateService /
    // yieldQuantum）。
    Container.register('eventBus', eventBus);
    Container.register('runRepository', runRepository as never);
    Container.register('sessions', sessions as never);
    Container.register('projects', projects as never);
    Container.register('messages', messages as never);
    Container.register('notifications', {registerTapHandling: jest.fn(() => jest.fn()), navigateToChatTab: jest.fn(), startKeepAliveService: jest.fn(async () => undefined), stopKeepAliveService: jest.fn(async () => undefined), notifyRunFinished: jest.fn(async () => undefined)} as never);
    // run 入口住 agentRunManager 行（同层依赖整改②）：manager 经 .run(scope, content,
    // options) 触达——断言面保持打在 runAgentTurn 上。
    Container.register('agentTurn', {run: runAgentTurn} as never);
    // 构造参数整改：旋钮收进 streamUnitTuning 行（原构造参数 settledGraceMs / yieldQuantum
    // 随行数据给；原 runStateService 持久层开关随纯内存死分支删除，触达一律经 runRepository 假件）。
    Container.register('streamUnitTuning', {settledGraceMs: options?.settledGraceMs, yieldQuantum: async () => undefined} as never);
    Container.register('tokenEstimatorFactory', {createForSession: () => StreamTokenEstimator.create(TOKEN_ESTIMATE_START_RATES)});
    const manager = new SessionStreamUnitManager();
    manager.markHydrated();
    return {eventBus, manager, db, messages, runAgentTurn};
}

function publishStarted(
    eventBus: SimpleEventBus,
    sessionId: string,
    runId: string,
    projectId = 'p',
): void {
    eventBus.publish(EVENT_AGENT_RUN_STARTED, {
        sessionId,
        projectId,
        runId,
    });
}

function publishFinished(
    eventBus: SimpleEventBus,
    sessionId: string,
    runId: string,
): void {
    eventBus.publish(EVENT_AGENT_RUN_FINISHED, {
        sessionId,
        projectId: 'p',
        runId,
        stopReason: 'done',
    });
}

function publishStepCommitted(
    eventBus: SimpleEventBus,
    sessionId: string,
    runId: string,
): void {
    eventBus.publish(EVENT_AGENT_STEP_COMMITTED, {
        sessionId,
        projectId: 'p',
        runId,
        phase: 'assistant',
    });
}

function publishTextDelta(
    eventBus: SimpleEventBus,
    sessionId: string,
    runId: string,
    text: string,
): void {
    eventBus.publish(EVENT_AGENT_STREAM_TEXT_DELTA, {
        sessionId,
        runId,
        text,
    });
}

function publishChildCreated(
    eventBus: SimpleEventBus,
    parentSessionId: string,
    childSessionId: string,
    title: string,
): void {
    eventBus.publish(EVENT_SUBAGENT_CHILD_SESSION_CREATED, {
        parentSessionId,
        projectId: 'p',
        childSessionId,
        title,
    });
}

/** 受理 + RUN_STARTED 回填，返回 running 态单元。 */
function startRunningRun(
    h: ReturnType<typeof createHarness>,
    sessionId: string,
    runId: string,
    projectId = 'p',
): void {
    h.runAgentTurn.mockImplementation(() => new Promise(() => undefined));
    expect(h.manager.startRun(sessionId, projectId, new UserInput('hi')).ok).toBe(true);
    publishStarted(h.eventBus, sessionId, runId, projectId);
}

/** 记录控制类消息的句柄（force 快照断言用）。 */
function createControlRecordingHandle(handleId: string): {
    readonly handle: SessionStreamWebviewHandle;
    readonly controls: unknown[];
} {
    const controls: unknown[] = [];
    return {
        handle: {
            handleId,
            onControlMessage: message => controls.push(message),
        },
        controls,
    };
}

beforeEach(() => {
    CoreServices.get('agentActivityService').decrement();
    jest.clearAllMocks();
    new AgentFinishedNotification().resetKeepAliveStateForTests();
    SessionViewCache.clearAll();
    jest.useFakeTimers();
    jest.setSystemTime(CLOCK_START_MS);
});

afterEach(() => {
    jest.useRealTimers();
    CoreServices.get('agentActivityService').decrement();
    new AgentFinishedNotification().resetKeepAliveStateForTests();
    SessionViewCache.clearAll();
});

describe('T-U5: 单元消息隔离（T-X 等价断言）', () => {
    it('两个并行会话各自单元的消息加载/缓存只含本会话行', async () => {
        const h = createHarness();
        h.db.set('sess-a', [
            makeMessage('sess-a', 1),
            makeMessage('sess-a', 2),
            makeMessage('sess-a', 3),
        ]);
        h.db.set('sess-b', [
            makeMessage('sess-b', 1),
            makeMessage('sess-b', 2),
        ]);
        startRunningRun(h, 'sess-a', 'ra', 'p1');
        startRunningRun(h, 'sess-b', 'rb', 'p2');

        await h.manager.loadSessionTailMessages('sess-a', {force: true});
        await h.manager.loadSessionTailMessages('sess-b', {force: true});

        // 消息面只含本会话的行（作用域守卫随单元化结构性消失）
        const snapA = h.manager.snapshot('sess-a');
        const snapB = h.manager.snapshot('sess-b');
        expect(snapA?.messages).toHaveLength(3);
        expect(snapA?.messages.every(m => m.sessionId === 'sess-a')).toBe(true);
        expect(snapB?.messages).toHaveLength(2);
        expect(snapB?.messages.every(m => m.sessionId === 'sess-b')).toBe(true);

        // 视图缓存按各自 (projectId, sessionId) 键落盘，只含属主会话的行
        const cacheA = SessionViewCache.get(SessionViewCache.key('p1', 'sess-a'));
        const cacheB = SessionViewCache.get(SessionViewCache.key('p2', 'sess-b'));
        expect(cacheA?.messages.every(m => m.sessionId === 'sess-a')).toBe(true);
        expect(cacheB?.messages.every(m => m.sessionId === 'sess-b')).toBe(true);

        // 回源调用按会话路由（Step 2 单查询化：tail 多取一条 = 分页大小 + 1）
        expect(h.messages.queryByParams).toHaveBeenCalledWith({
            sessionId: 'sess-a',
            limit: SESSION_STREAM_MESSAGES_PAGE_SIZE + 1,
            descending: true,
        });
        expect(h.messages.queryByParams).toHaveBeenCalledWith({
            sessionId: 'sess-b',
            limit: SESSION_STREAM_MESSAGES_PAGE_SIZE + 1,
            descending: true,
        });
    });

    it('hydrate 语义：缓存命中不回源 DB；miss 回源并写缓存', async () => {
        const h = createHarness();
        // 预置 A 的视图缓存（会话切换水合命中路径）
        SessionViewCache.set(SessionViewCache.key('p1', 'sess-a'), {
            messages: [makeMessage('sess-a', 9, 'assistant')],
            hasMoreMessages: false,
        });
        h.db.set('sess-b', [makeMessage('sess-b', 1), makeMessage('sess-b', 2)]);
        startRunningRun(h, 'sess-a', 'ra', 'p1');
        startRunningRun(h, 'sess-b', 'rb', 'p1');

        // 命中：直接采纳缓存行，不回源
        const loadedA = await h.manager.loadSessionTailMessages('sess-a');
        if (!loadedA.ok) throw loadedA.error;
        const rowsA = loadedA.value;
        expect(rowsA).toHaveLength(1);
        expect(rowsA?.[0].seq).toBe(9);
        expect(h.messages.queryByParams).not.toHaveBeenCalled();

        // miss：回源 DB + 单查询 hasMore 判定 + 写缓存。
        // 用 force 回源验证写缓存：运行中单元的非 force 回源有意不写视图缓存
        // （DB 里可能已有本 step 的流式半截行，c902836ec 拍板），force 回源
        // （step/settle 边界的权威回源）才照常写。
        const loadedB = await h.manager.loadSessionTailMessages('sess-b', {force: true});
        if (!loadedB.ok) throw loadedB.error;
        const rowsB = loadedB.value;
        expect(rowsB).toHaveLength(2);
        expect(h.messages.queryByParams).toHaveBeenCalledWith({
            sessionId: 'sess-b',
            limit: SESSION_STREAM_MESSAGES_PAGE_SIZE + 1,
            descending: true,
        });
        // 单查询：tail 一次取页大小+1 判定 hasMore，没有第二次探针查询
        expect(h.messages.queryByParams).toHaveBeenCalledTimes(1);
        const cacheB = SessionViewCache.get(SessionViewCache.key('p1', 'sess-b'));
        expect(cacheB?.messages).toHaveLength(2);
        expect(cacheB?.hasMoreMessages).toBe(false); // 单查询：不足一页即无更多
    });

    it('分页：tail 40 + 单查询 hasMore 判定，向上翻页补齐后缓存同步', async () => {
        const h = createHarness();
        h.db.set(
            'sess-a',
            Array.from({length: 50}, (_, i) => makeMessage('sess-a', i + 1)),
        );
        startRunningRun(h, 'sess-a', 'ra', 'p1');

        await h.manager.loadSessionTailMessages('sess-a', {force: true});
        let snap = h.manager.snapshot('sess-a');
        expect(snap?.messages).toHaveLength(SESSION_STREAM_MESSAGES_PAGE_SIZE);
        expect(snap?.messages[0].seq).toBe(11);
        expect(snap?.hasMoreMessages).toBe(true); // 多取的一条证明还有 seq<11 的行

        await h.manager.loadOlderSessionMessages('sess-a');
        snap = h.manager.snapshot('sess-a');
        expect(snap?.messages).toHaveLength(50);
        expect(snap?.messages[0].seq).toBe(1); // 更早行 prepend 到头部
        expect(snap?.messages[49].seq).toBe(50);
        expect(snap?.hasMoreMessages).toBe(false); // 不足一整页 → 无更多
        expect(snap?.loadingMoreMessages).toBe(false); // 防重入标志复位

        // 分页结果同步写视图缓存（重进水合到完整 50 行）
        const cache = SessionViewCache.get(SessionViewCache.key('p1', 'sess-a'));
        expect(cache?.messages).toHaveLength(50);
        expect(cache?.hasMoreMessages).toBe(false);
    });
});

describe('T-U5: 后台收尾缓存刷新（消息丢失回归）', () => {
    it('会话 B 无 attach 时其 FINISHED 后 view cache 仍被刷新，重进即最新', async () => {
        const h = createHarness();
        h.db.set('sess-b', [makeMessage('sess-b', 1, 'user')]);
        // 无任何 webview attach 的后台会话
        startRunningRun(h, 'sess-b', 'rb', 'p2');
        publishTextDelta(h.eventBus, 'sess-b', 'rb', '后台生成中');
        advanceStreamTimers();

        // core 落库最终 assistant 行后收尾
        h.db.get('sess-b')!.push(makeMessage('sess-b', 2, 'assistant'));
        publishFinished(h.eventBus, 'sess-b', 'rb');
        await flushAsync();

        // 单元收尾：settled 且消息面拿到最终行
        const settled = h.manager.snapshot('sess-b');
        expect(settled?.status).toBe('finished');
        expect(settled?.messages).toHaveLength(2);
        expect(settled?.messages[1].role).toBe('assistant');

        // 无 attach 也照常刷视图缓存——重进水合即最新
        const cacheB = SessionViewCache.get(SessionViewCache.key('p2', 'sess-b'));
        expect(cacheB?.messages).toHaveLength(2);
        expect(cacheB?.messages.some(m => m.role === 'assistant')).toBe(true);

        // 重进（非 force load）：缓存命中返回最终行、不再回源 DB
        const tailCallsBefore = h.messages.queryByParams.mock.calls.length;
        const loadedTail = await h.manager.loadSessionTailMessages('sess-b');
        if (!loadedTail.ok) throw loadedTail.error;
        const rows = loadedTail.value;
        expect(rows).toHaveLength(2);
        expect(h.messages.queryByParams.mock.calls.length).toBe(
            tailCallsBefore,
        );
        expect(CoreServices.get('agentActivityService').isActive()).toBe(false);
    });
});

describe('step 级 reload：STEP_COMMITTED 后落库行进消息面与缓存', () => {
    it('step 边界冲刷 partial 后 force 回源，拿到本 step 落库行', async () => {
        const h = createHarness();
        h.db.set('sess-a', [makeMessage('sess-a', 1, 'user')]);
        startRunningRun(h, 'sess-a', 'ra', 'p1');
        await h.manager.loadSessionTailMessages('sess-a', {force: true});
        expect(h.manager.snapshot('sess-a')?.messages).toHaveLength(1);

        // step 提交：core 已把本 step 的 assistant 行落库
        h.db.get('sess-a')!.push(makeMessage('sess-a', 2, 'assistant'));
        publishStepCommitted(h.eventBus, 'sess-a', 'ra');
        await flushAsync();

        const snap = h.manager.snapshot('sess-a');
        expect(snap?.partialText).toBe(''); // 冲刷后 partial 清零（管线语义）
        expect(snap?.messages).toHaveLength(2);
        expect(snap?.messages[1].role).toBe('assistant');
        expect(SessionViewCache.get(SessionViewCache.key('p1', 'sess-a'))?.messages)
            .toHaveLength(2);
    });
});

describe('T-U6: subagent 长任务期间消息可见（force 快照驱动）', () => {
    it('child 创建登记/父收尾清空自动广播 force-snapshot；期间消息面与流式照常可取', async () => {
        const h = createHarness();
        h.db.set('sess-a', [makeMessage('sess-a', 1, 'user')]);
        startRunningRun(h, 'sess-a', 'ra', 'p1');
        const w1 = createControlRecordingHandle('w1');
        h.manager.attachWebview('sess-a', w1.handle);
        await h.manager.loadSessionTailMessages('sess-a', {force: true});

        // 长任务开始：task 工具创建子会话 → pending 登记 + force 快照直发驱动
        publishChildCreated(h.eventBus, 'sess-a', 'child-1', '调研任务');
        expect(h.manager.snapshot('sess-a')?.pendingChildren).toEqual([
            'child-1',
        ]);
        expect(w1.controls).toEqual([{type: 'force-snapshot'}]);

        // child 活跃期间：父会话消息面照常可取、流式 partial 照常累积
        publishTextDelta(h.eventBus, 'sess-a', 'ra', '子代理跑着呢');
        advanceStreamTimers();
        const snap = h.manager.snapshot('sess-a');
        expect(snap?.messages).toHaveLength(1);
        expect(snap?.partialText).toBe('子代理跑着呢');
        expect(snap?.status).toBe('running');

        // 子会话 run 终态：链接保留（并行 task 批整批 fork-join，tool_results
        // 要等最慢子 agent 完成才落库，窗口期任务卡可点性由 pending 映射承担）
        // 且不广播——pending 集合未变化
        publishFinished(h.eventBus, 'child-1', 'run-child');
        await flushAsync();
        expect(h.manager.snapshot('sess-a')?.pendingChildren).toEqual([
            'child-1',
        ]);
        expect(w1.controls).toHaveLength(1); // 子终态不再触发 force 快照
        // 父 run 不受子终态影响
        expect(h.manager.snapshot('sess-a')?.status).toBe('running');

        // 父 run 收尾：链接清空（任务卡可点性交给 task 结果的 result.value.subagentSessionId）+ force 快照广播刷新基线
        publishFinished(h.eventBus, 'sess-a', 'ra');
        expect(h.manager.snapshot('sess-a')?.pendingChildren).toEqual([]);
        expect(w1.controls).toHaveLength(2);
        expect(w1.controls[1]).toEqual({type: 'force-snapshot'});
    });

    it('force 快照广播只走控制通道，不产生流式载荷', async () => {
        const h = createHarness();
        startRunningRun(h, 'sess-a', 'ra', 'p1');
        const payloads: unknown[] = [];
        const controls: unknown[] = [];
        h.manager.attachWebview('sess-a', {
            handleId: 'w1',
            onStreamPayload: payload => payloads.push(payload),
            onControlMessage: message => controls.push(message),
        });

        publishChildCreated(h.eventBus, 'sess-a', 'child-1', '任务');
        expect(controls).toEqual([{type: 'force-snapshot'}]);
        expect(payloads).toEqual([]); // 快照驱动不是流式推送
    });
});

describe('回归: 消息面引用稳定（无关会话事件不打穿 webview memo）', () => {
    it('B 的无关事件后 readMessagesSnapshot(A).messages 引用不变；A 消息面真实变化后换新引用', async () => {
        const h = createHarness();
        h.db.set('sess-a', [makeMessage('sess-a', 1, 'user')]);
        h.db.set('sess-b', [makeMessage('sess-b', 1, 'user')]);
        startRunningRun(h, 'sess-a', 'ra', 'p1');
        startRunningRun(h, 'sess-b', 'rb', 'p2');
        await h.manager.loadSessionTailMessages('sess-a', {force: true});
        await h.manager.loadSessionTailMessages('sess-b', {force: true});

        const refBefore = h.manager.readMessagesSnapshot('sess-a')?.messages;
        expect(refBefore).toHaveLength(1);

        // 会话 B 的无关事件（delta + 64ms apply 节拍通知）：A 的消息面引用必须
        // 不变——ChatTabProvider 在任意会话的 notify 后都会 readMessagesSnapshot
        // 重建视图，messages 引用一变 webview memo 即被打穿、隐藏 webview 被
        // 全量快照记脏（返回白帧）
        publishTextDelta(h.eventBus, 'sess-b', 'rb', 'B 会话自己生成');
        advanceStreamTimers();
        expect(h.manager.readMessagesSnapshot('sess-a')?.messages).toBe(refBefore);

        // A 自己的 delta：partial 是流式面而非落库消息面——messages 引用不变，
        // partial 照常更新（引用稳定不等于假稳定）
        publishTextDelta(h.eventBus, 'sess-a', 'ra', 'A 会话正文');
        advanceStreamTimers();
        expect(h.manager.readMessagesSnapshot('sess-a')?.messages).toBe(refBefore);
        expect(h.manager.snapshot('sess-a')?.partialText).toBe('A 会话正文');

        // A 的消息面真实变化（step 落库新行 + force reload）：内容变了必须换新
        // 引用——否则 webview 漏渲染新行
        h.db.get('sess-a')!.push(makeMessage('sess-a', 2, 'assistant'));
        publishStepCommitted(h.eventBus, 'sess-a', 'ra');
        await flushAsync();
        const refAfterGrowth = h.manager.readMessagesSnapshot('sess-a')?.messages;
        expect(refAfterGrowth).not.toBe(refBefore);
        expect(refAfterGrowth).toHaveLength(2);
        expect(refAfterGrowth?.[1].role).toBe('assistant');

        // 内容未变的 force reload（step 边界但无新落库行，行对象未变）：引用保持
        publishStepCommitted(h.eventBus, 'sess-a', 'ra');
        await flushAsync();
        expect(h.manager.readMessagesSnapshot('sess-a')?.messages).toBe(
            refAfterGrowth,
        );
    });
});

describe('cr2-E-1: 缓存水合的窗口化只限冷启动', () => {
    it('先翻页把面撑到 >40 再非 force 水合：消息面不减少、hasMore 保持真', async () => {
        const h = createHarness();
        // 3 页 = 120 行：tail 取 40 + hasMore 探针后向上翻两页能到 100 条（>40）
        const total = SESSION_VIEW_HYDRATE_WINDOW * 3;
        h.db.set(
            'sess-a',
            Array.from({length: total}, (_, i) => makeMessage('sess-a', i + 1)),
        );
        startRunningRun(h, 'sess-a', 'ra', 'p1');

        // 冷启动：force 回源拿一屏 + hasMore
        await h.manager.loadSessionTailMessages('sess-a', {force: true});
        let snap = h.manager.snapshot('sess-a');
        expect(snap?.messages).toHaveLength(SESSION_STREAM_MESSAGES_PAGE_SIZE);
        expect(snap?.hasMoreMessages).toBe(true);

        // 用户向上翻页：每翻一页都 prepend 并把整面写回 view cache
        await h.manager.loadOlderSessionMessages('sess-a');
        await h.manager.loadOlderSessionMessages('sess-a');
        snap = h.manager.snapshot('sess-a');
        const grown = snap?.messages.length ?? 0;
        expect(grown).toBeGreaterThan(SESSION_STREAM_MESSAGES_PAGE_SIZE);
        expect(snap?.messages[0].seq).toBe(total - grown + 1);
        expect(snap?.hasMoreMessages).toBe(true);
        expect(SessionViewCache.get(SessionViewCache.key('p1', 'sess-a'))?.messages)
            .toHaveLength(grown);

        // 非 force 重进/切会话：缓存命中水合——面已非空，必须整面收下
        const loadedRows = await h.manager.loadSessionTailMessages('sess-a', {
            projectId: 'p1',
        });
        if (!loadedRows.ok) throw loadedRows.error;
        const rows = loadedRows.value;
        expect(rows).toHaveLength(grown);
        snap = h.manager.snapshot('sess-a');
        expect(snap?.messages).toHaveLength(grown); // 没被截回 40
        expect(snap?.messages[0].seq).toBe(total - grown + 1);
        expect(snap?.hasMoreMessages).toBe(true);
    });

    it('idle 路径同款守卫：idle 分页撑开的面，非 force 水合不截回一屏', async () => {
        const h = createHarness();
        const total = SESSION_STREAM_MESSAGES_PAGE_SIZE * 3;
        h.db.set(
            'sess-a',
            Array.from({length: total}, (_, i) => makeMessage('sess-a', i + 1)),
        );
        // 不 startRun → 无单元，全程走 idle 路径
        await h.manager.loadSessionTailMessages('sess-a', {
            force: true,
            projectId: 'p1',
        });
        await h.manager.loadOlderSessionMessages('sess-a', 'p1');
        const grown = h.manager.readMessagesSnapshot('sess-a')?.messages.length ?? 0;
        expect(grown).toBeGreaterThan(SESSION_STREAM_MESSAGES_PAGE_SIZE);

        // 非 force + 带 projectId：命中缓存水合，idle 面非空 → 整面收下
        const loadedRows = await h.manager.loadSessionTailMessages('sess-a', {
            projectId: 'p1',
        });
        if (!loadedRows.ok) throw loadedRows.error;
        const rows = loadedRows.value;
        expect(rows).toHaveLength(grown);
        const view = h.manager.readMessagesSnapshot('sess-a');
        expect(view?.messages).toHaveLength(grown);
        expect(view?.hasMoreMessages).toBe(true);
    });
});

describe('T-H4: idle tail 单查询多取（init-busy-yield Step 2）', () => {
    it('无单元走 idle 路径：tail 一次取页大小+1，hasMore=true 时裁去最旧一行（首行）', async () => {
        const h = createHarness();
        h.db.set(
            'sess-a',
            Array.from({length: 50}, (_, i) => makeMessage('sess-a', i + 1)),
        );
        // 不 startRun（无单元）→ loadSessionTailMessages 走 manager 的 idle 路径
        const loadedTail = await h.manager.loadSessionTailMessages('sess-a', {
            force: true,
            projectId: 'p1',
        });
        if (!loadedTail.ok) throw loadedTail.error;
        const rows = loadedTail.value;

        // 一次往返：tail 查询 limit = 页大小 + 1，无第二次探针查询
        expect(h.messages.queryByParams).toHaveBeenCalledTimes(1);
        expect(h.messages.queryByParams).toHaveBeenCalledWith({
            sessionId: 'sess-a',
            limit: SESSION_STREAM_MESSAGES_PAGE_SIZE + 1,
            descending: true,
        });

        // 裁去的是多取的最旧一行（升序数组首行 seq=10，不是末行）：首行 seq=11
        expect(rows).toHaveLength(SESSION_STREAM_MESSAGES_PAGE_SIZE);
        expect(rows?.[0].seq).toBe(11);
        expect(rows?.[SESSION_STREAM_MESSAGES_PAGE_SIZE - 1].seq).toBe(50);

        // idle 视图与缓存同步（hasMore 判定与裁剪后行集）
        const view = h.manager.readMessagesSnapshot('sess-a');
        expect(view?.hasMoreMessages).toBe(true);
        expect(view?.messages).toHaveLength(SESSION_STREAM_MESSAGES_PAGE_SIZE);
        const cache = SessionViewCache.get(SessionViewCache.key('p1', 'sess-a'));
        expect(cache?.messages).toHaveLength(SESSION_STREAM_MESSAGES_PAGE_SIZE);
        expect(cache?.messages[0].seq).toBe(11);
        expect(cache?.hasMoreMessages).toBe(true);
    });

    it('不足一页时 hasMore=false 原样采纳（无裁剪），缓存口径不变', async () => {
        const h = createHarness();
        h.db.set('sess-a', [makeMessage('sess-a', 1), makeMessage('sess-a', 2)]);
        const loadedTail = await h.manager.loadSessionTailMessages('sess-a', {
            force: true,
            projectId: 'p1',
        });
        if (!loadedTail.ok) throw loadedTail.error;
        const rows = loadedTail.value;
        expect(rows).toHaveLength(2);
        expect(rows?.[0].seq).toBe(1);
        // 单查询：不足一页原样采纳，没有第二次探针查询
        expect(h.messages.queryByParams).toHaveBeenCalledTimes(1);
        expect(h.manager.readMessagesSnapshot('sess-a')?.hasMoreMessages).toBe(
            false,
        );
        expect(
            SessionViewCache.get(SessionViewCache.key('p1', 'sess-a'))?.hasMoreMessages,
        ).toBe(false);
    });

    it('idle 分页照常走 queryByParams（beforeSeq 锚）：prepend 更早行后视图与缓存补齐', async () => {
        const h = createHarness();
        h.db.set(
            'sess-a',
            Array.from({length: 50}, (_, i) => makeMessage('sess-a', i + 1)),
        );
        await h.manager.loadSessionTailMessages('sess-a', {
            force: true,
            projectId: 'p1',
        });
        await h.manager.loadOlderSessionMessages('sess-a', 'p1');

        const view = h.manager.readMessagesSnapshot('sess-a');
        expect(view?.messages).toHaveLength(50);
        expect(view?.messages[0].seq).toBe(1);
        expect(view?.hasMoreMessages).toBe(false); // 不足一整页 → 无更多
        expect(
            SessionViewCache.get(SessionViewCache.key('p1', 'sess-a'))?.messages,
        ).toHaveLength(50);
    });

    it('idle 路径引用稳定：无关会话的受理/通知不打穿已加载 idle 视图的引用', async () => {
        const h = createHarness();
        h.db.set('sess-a', [makeMessage('sess-a', 1, 'user')]);
        h.db.set('sess-b', [makeMessage('sess-b', 1, 'user')]);
        await h.manager.loadSessionTailMessages('sess-a', {
            force: true,
            projectId: 'p1',
        });
        const refBefore = h.manager.readMessagesSnapshot('sess-a')?.messages;
        expect(refBefore).toHaveLength(1);

        // 无关会话受理触发全局通知：sess-a 的 idle 视图未被重写，引用保持
        startRunningRun(h, 'sess-b', 'rb', 'p2');
        expect(h.manager.readMessagesSnapshot('sess-a')?.messages).toBe(refBefore);
    });
});

/**
 * CR L1-5：idle 上翻的 in-flight 态不参与 LRU 淘汰。
 *
 * 病灶（apps/P2-1）：`loadIdleOlderMessages` 的「读 LRU → 置
 * `loadingMoreMessages` → await 回源 → 读 LRU 合并写回」是跨 await 的
 * 读-改-写。标记与数据同在 500 LRU 表内时，await 窗口期只要别的路径灌进
 * `500 + 1` 个 sessionId，本会话条目即被淘汰，
 * await 落地读到 null ⇒ 本次「上翻更早消息」被静默丢弃（不崩溃、不报错，
 * 用户往上翻就是空，而且再也翻不出来）。
 *
 * 修法：in-flight 标记与兜底基线挪进不参与淘汰的 `idleLoadingMore`；
 * await 落地时即便条目已被淘汰，也用基线合并并把结果 set 回 LRU。
 *
 * 观测面是「注入真实淘汰后的最终消息面 + 回源次数 + in-flight 标记」，
 * 不是「map 里有没有这个 key」这种能被实现换形态绕开的弱观测。
 */
describe('CR L1-5: idle 上翻 in-flight 不受 LRU 淘汰影响', () => {
    /** 与 manager 两张常驻表的 500 LRU 上限同值。 */
    const CAP = 500;

    /** 页面大小 40 + 10：tail 取 seq 11..50，上翻一页补 seq 1..10。 */
    function seedPagedSession(
        h: ReturnType<typeof createHarness>,
        sessionId = 'sess-a',
    ): void {
        h.db.set(
            sessionId,
            Array.from({length: 50}, (_, i) => makeMessage(sessionId, i + 1)),
        );
    }

    /** 灌别的会话的消息面（公开入口 hydrateSessionMessages，无单元即写入 LRU）。 */
    function floodIdleViews(
        h: ReturnType<typeof createHarness>,
        count: number,
    ): void {
        for (let i = 0; i < count; i++) {
            h.manager.hydrateSessionMessages(`flood-${i}`, 'p1');
        }
    }

    it('L1-5-a 淘汰注入：await 窗口期本会话被淘汰，本页数据仍落地', async () => {
        const h = createHarness();
        seedPagedSession(h);
        await h.manager.loadSessionTailMessages('sess-a', {
            force: true,
            projectId: 'p1',
        });
        expect(h.manager.readMessagesSnapshot('sess-a')?.messages).toHaveLength(40);

        // 把分页回源悬挂在可控 promise 上：淘汰注入发生在它的 await
        // 窗口内（真实复现「别的路径在窗口期把 LRU 灌满」）。
        // 读口收敛后 tail 与分页共用 queryByParams：只悬挂分页调用（带
        // beforeSeq），tail 调用透传默认内存实现。
        let releasePage: () => void = () => undefined;
        const inFlightFlagDuringWindow: Array<boolean | undefined> = [];
        let entriesSizeDuringWindow = 0;
        const defaultQuery = h.messages.queryByParams.getMockImplementation()!;
        h.messages.queryByParams.mockImplementation(
            (params: {sessionId?: string; limit?: number; beforeSeq?: number}) => {
                if (params.beforeSeq == null) {
                    return defaultQuery(params);
                }
                // 窗口内先记一次 in-flight 标记（此时 sess-a 还是表里唯一一条，
                // 读口刷新新鲜度不影响它「最旧」的位置）
                inFlightFlagDuringWindow.push(
                    h.manager.readMessagesSnapshot('sess-a')?.loadingMoreMessages,
                );
                // 注入淘汰：CAP+1 个别的会话把 sess-a 挤出 LRU
                floodIdleViews(h, CAP + 1);
                entriesSizeDuringWindow = h.manager.idleMessageViewsSize();
                const rows = [...(h.db.get(params.sessionId ?? '') ?? [])].sort((a, b) => b.seq - a.seq);
                const beforeSeq = params.beforeSeq;
                const filtered = rows.filter(r => r.seq < (beforeSeq as number));
                return new Promise<{ok: true; value: ChatMessageData[]}>(
                    resolve => {
                        releasePage = () =>
                            resolve({ok: true as const, value: filtered.slice(0, params.limit ?? filtered.length)});
                    },
                );
            },
        );

        const pending = h.manager.loadOlderSessionMessages('sess-a', 'p1');
        // 窗口期内 in-flight 标记为 true
        expect(inFlightFlagDuringWindow).toEqual([true]);
        // 注入确实生效：LRU 封顶且 sess-a 已被淘汰
        expect(entriesSizeDuringWindow).toBe(CAP);
        expect(h.manager.readMessagesSnapshot('sess-a')).toBeNull();

        // 放行 await：回源结果在「条目已被淘汰」的状态下落地
        releasePage();
        await pending;

        // 关键断言：被淘汰不等于丢数据——本页仍落地（seq 1..50 齐、缓存同步）
        const view = h.manager.readMessagesSnapshot('sess-a');
        expect(view?.messages).toHaveLength(50);
        expect(view?.messages[0].seq).toBe(1);
        expect(view?.messages[49].seq).toBe(50);
        expect(view?.hasMoreMessages).toBe(false);
        expect(view?.loadingMoreMessages).toBe(false); // 标记已复位
        expect(
            SessionViewCache.get(SessionViewCache.key('p1', 'sess-a'))?.messages,
        ).toHaveLength(50);
    });

    it('L1-5-b 淘汰注入 + 并发上翻：条目被重建后重入仍被 in-flight 拦住', async () => {
        const h = createHarness();
        seedPagedSession(h);
        await h.manager.loadSessionTailMessages('sess-a', {
            force: true,
            projectId: 'p1',
        });

        let releasePage!: () => void;
        // 读口收敛后 tail 与分页共用 queryByParams：只悬挂分页调用（带
        // beforeSeq），否则窗口期内的 force tail 回源也会挂在这条 promise 上。
        const defaultQuery = h.messages.queryByParams.getMockImplementation()!;
        h.messages.queryByParams.mockImplementation(
            (params: {beforeSeq?: number}) =>
                params.beforeSeq == null
                    ? defaultQuery(params)
                    : new Promise<{ok: true; value: ChatMessageData[]}>(resolve => {
                          releasePage = () => resolve({ok: true as const, value: []});
                      }),
        );

        const pending = h.manager.loadOlderSessionMessages('sess-a', 'p1');
        expect(
            h.manager.readMessagesSnapshot('sess-a')?.loadingMoreMessages,
        ).toBe(true);

        // 窗口期：把 LRU 灌满淘汰掉 sess-a，再用 tail 加载把它的条目重建出来
        // （重建出来的条目若带着「不在表内」的标记语义，重入守卫就会失效）。
        floodIdleViews(h, CAP + 1);
        expect(h.manager.readMessagesSnapshot('sess-a')).toBeNull();
        await h.manager.loadSessionTailMessages('sess-a', {
            force: true,
            projectId: 'p1',
        });
        expect(h.manager.readMessagesSnapshot('sess-a')).not.toBeNull();

        // 并发上翻：必须被 in-flight 守卫拦下，不发第二次回源
        // （不 await：若守卫失效，第二次会挂在 mock 的空 promise 上，断言照样红）
        void h.manager.loadOlderSessionMessages('sess-a', 'p1');
        await Promise.resolve();
        // 分页回源（带 beforeSeq 的 queryByParams）只发起过一次
        const pageCalls = h.messages.queryByParams.mock.calls.filter(
            call => (call[0] as {beforeSeq?: number}).beforeSeq != null,
        );
        expect(pageCalls).toHaveLength(1);

        releasePage();
        await pending;
        expect(
            h.manager.readMessagesSnapshot('sess-a')?.loadingMoreMessages,
        ).toBe(false);
    });
});

/**
 * F-B3（H2）：同一 childSessionId 在 30s 宽限期内连跑两轮。
 * 第一轮 settled 单元仍挂在注册表里，第二轮 RUN_STARTED 的 markRunning 会被状态守卫拒绝；
 * 必须是「消耗型 + settled」才走替换吸收，替换后新 runId 生效、旧 partial/指标清零、
 * webview 句柄继承、并立刻回源加载历史；消耗型单元始终不写 run_state 行。
 */
describe('F-B3 复用子会话：宽限期内二次 RUN_STARTED 替换吸收（H2）', () => {
    it('新单元接管 runId、旧 partial 清空、句柄继承、立刻回源历史、不写 run_state', async () => {
        const runState = {
            upsert: jest.fn(async () => undefined),
            settle: jest.fn(async () => undefined),
            listByStatuses: jest.fn(async () => []),
        };
        const h = createHarness({runStateService: runState});
        h.db.set('kid', [makeMessage('kid', 1, 'user')]);

        // 第一轮：子会话 run 由 core 发起，manager 只做消耗型落点（屏幕侧订阅注入）
        publishStarted(h.eventBus, 'kid', 'r1');
        const recorder = {payloads: [] as unknown[]};
        const handle: SessionStreamWebviewHandle = {
            handleId: 'w-kid',
            onStreamPayload: payload => recorder.payloads.push(payload),
        };
        h.manager.attachWebview('kid', handle);
        publishTextDelta(h.eventBus, 'kid', 'r1', '第一轮半截');
        advanceStreamTimers();
        expect(h.manager.snapshot('kid')?.partialText).toBe('第一轮半截');
        publishFinished(h.eventBus, 'kid', 'r1');
        advanceStreamTimers();
        expect(h.manager.snapshot('kid')?.status).toBe('finished');

        // 宽限期内第二轮：撞上 settled 旧单元 → 替换吸收（不静默丢弃后续事件）
        publishStarted(h.eventBus, 'kid', 'r2');
        await flushAsync();

        const snap = h.manager.snapshot('kid');
        expect(snap?.status).toBe('running');
        // 旧单元的流式残留不带进新单元
        expect(snap?.partialText).toBe('');
        expect(snap?.partialThinking).toBe('');
        expect(snap?.metrics.textChars).toBe(0);
        // 新单元 messages 起点为空，必须立刻回源填历史（否则二轮开场空白）
        expect(snap?.messages.map(m => m.seq)).toEqual([1]);
        expect(h.messages.queryByParams).toHaveBeenCalledWith({
            sessionId: 'kid',
            limit: SESSION_STREAM_MESSAGES_PAGE_SIZE + 1,
            descending: true,
        });
        // 消耗型单元不写持久层
        expect(runState.upsert).not.toHaveBeenCalled();

        // 句柄继承：第二轮 delta 仍能推到同一个 webview
        const before = recorder.payloads.length;
        publishTextDelta(h.eventBus, 'kid', 'r2', '第二轮');
        advanceStreamTimers();
        expect(recorder.payloads.length).toBeGreaterThan(before);
        expect(h.manager.snapshot('kid')?.partialText).toBe('第二轮');

        // —— 替换后新单元的副作用面（spec F-B3 三件）——

        // ① 重进不注入：新句柄零 stream-delta；快照 streamRows 携带完整当前行
        const secondRunStreamId = h.manager.snapshot('kid')?.streamRows.at(-1)
            ?.streamId;
        const late = {payloads: [] as unknown[]};
        h.manager.attachWebview('kid', {
            handleId: 'w-kid-2',
            onStreamPayload: payload => late.payloads.push(payload),
        });
        expect(
            late.payloads.filter(
                payload => (payload as {type?: string}).type === 'stream-delta',
            ),
        ).toHaveLength(0);
        expect(h.manager.snapshot('kid')?.streamRows.at(-1)).toMatchObject({
            streamId: secondRunStreamId,
            status: 'streaming',
            text: '第二轮',
        });

        // ② 二轮 STEP 按新 runId 收口：partial 清零，metrics 保留（属于二轮自己）
        publishStepCommitted(h.eventBus, 'kid', 'r2');
        const afterStep = h.manager.snapshot('kid');
        expect(afterStep?.partialText).toBe('');
        expect(afterStep?.metrics.textChars).toBeGreaterThan(0);

        // ③ 二轮 FINISHED 能被 finishRun 收口（runId 没回填就会永远 running），
        // 且消耗型单元照旧不写持久层、不发完成通知。
        //（对象装配拍板②后通知经登记行 notifications 触达：spy 打在 harness 登记的
        // 同一替身实例上，断言面不变。）
        const notifySpy = jest
            .spyOn(Container.get('notifications'), 'notifyRunFinished')
            .mockResolvedValue(undefined);
        try {
            publishFinished(h.eventBus, 'kid', 'r2');
            await flushAsync();
            expect(h.manager.snapshot('kid')?.status).toBe('finished');
            expect(runState.upsert).not.toHaveBeenCalled();
            expect(runState.settle).not.toHaveBeenCalled();
            expect(notifySpy).not.toHaveBeenCalled();
        } finally {
            notifySpy.mockRestore();
        }
    });
});

/**
 * 替换吸收的两个「不该替换」守卫（F-B3 的反向面）：
 * ① 发起型 settled 单元收到迟到/重复 RUN_STARTED 必须不复活（startRun 负责替换）；
 * ② 消费型但 running（另一 run 在飞）收到不同 runId 必须保持原 runId；
 * ③ 消费型 settled 但同一 runId 重复 STARTED 必须不重建（该 runId 的终态已消费）。
 */
describe('F-B3 守卫：替换吸收只发生在「消费型 + settled + 换了 runId」', () => {
    it('发起型 settled 单元收到新 runId 的 RUN_STARTED 不复活', async () => {
        const h = createHarness();
        // 发起型 run 必须「在飞」（runAgentTurn 挂起）：若它立刻 resolve，startRun 的
        // .then 兜底会把单元摘掉，后续 RUN_STARTED 会走消费型落点，测的就不是这道守卫。
        h.runAgentTurn.mockImplementation(() => new Promise(() => undefined));
        h.manager.startRun('a', 'p', new UserInput('hi'));
        await flushAsync();
        publishStarted(h.eventBus, 'a', 'r1');
        publishFinished(h.eventBus, 'a', 'r1');
        await flushAsync();
        expect(h.manager.snapshot('a')?.status).toBe('finished');

        publishStarted(h.eventBus, 'a', 'r2');
        await flushAsync();

        const snap = h.manager.snapshot('a');
        expect(snap?.status).toBe('finished');
        expect(snap?.runId).toBe('r1');
    });

    it('消费型 running（另一 run 在飞）收到不同 runId 保持原 runId', async () => {
        const h = createHarness();
        publishStarted(h.eventBus, 'kid', 'r1');
        expect(h.manager.snapshot('kid')?.status).toBe('running');

        publishStarted(h.eventBus, 'kid', 'r2');
        await flushAsync();

        const snap = h.manager.snapshot('kid');
        expect(snap?.status).toBe('running');
        expect(snap?.runId).toBe('r1');
    });

    it('消费型 settled 但同一 runId 重复 STARTED 不重建（不造幽灵 running）', async () => {
        const h = createHarness();
        h.db.set('kid', [makeMessage('kid', 1, 'user')]);
        publishStarted(h.eventBus, 'kid', 'r1');
        publishTextDelta(h.eventBus, 'kid', 'r1', '半截');
        advanceStreamTimers();
        publishFinished(h.eventBus, 'kid', 'r1');
        await flushAsync();
        expect(h.manager.snapshot('kid')?.status).toBe('finished');

        // 同 runId 的重复 STARTED（真机轮曾有「回填双发」）：终态已消费，不得重建
        publishStarted(h.eventBus, 'kid', 'r1');
        await flushAsync();

        const snap = h.manager.snapshot('kid');
        expect(snap?.status).toBe('finished');
        expect(snap?.runId).toBe('r1');
    });
});
