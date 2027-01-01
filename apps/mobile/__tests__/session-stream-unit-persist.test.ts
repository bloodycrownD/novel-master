/**
 * 会话流式单元持久化测试（Step 5 — phase-persist-writethrough）。
 *
 * 覆盖：
 * - T-U7：写通节流合并（250ms 内多次 delta 只一次 upsert）/ step 边界
 *   立即刷 / 大载荷降频 1s；水合建 interrupted 单元（partial/指标/链接
 *   全恢复、无 coalescer）；正常收尾 → settle 落库 + settled 投影更新
 *   +「重启」（新 manager 实例 + 同服务数据）后 settled 投影回填可读
 *   「上次生成」；
 * - T-U12（完整版）：interrupted 单元上 startRun → 门禁不阻塞、替换吸收、
 *   无双单元、指标按新 run 重置、无旧写覆盖新行；
 * - dispose：在途 coalescer 尽力 flush（成功落盘 / 失败吞错均不阻塞）；
 * - T-H1/H2/H3（init-busy-yield Step 2 水合分片）：全有或全无（分片期间
 *   snapshot 恒 null）、让步可插队（插入的同步任务在让步点执行）、
 *   disposed 中止（让步点后 dispose，后续行不再 adopt）。
 *
 * 写通 coalescer 另附模块级单测（三态语义 / 降频档 / 僵尸写防御）。
 *
 * @module test/session-stream-unit-persist
 */
import {describe, expect, it, jest, beforeEach, afterEach} from '@jest/globals';
import {EVENT_AGENT_RUN_FINISHED, EVENT_AGENT_RUN_STARTED, EVENT_AGENT_STEP_COMMITTED, EVENT_AGENT_STREAM_TEXT_DELTA, EVENT_AGENT_STREAM_THINKING_DELTA} from '@novel-master/core/model/events';
import {ABORT_KEY} from '@novel-master/core/model/abort';
import {AbortScopeFactory, Result, SimpleEventBus, TOKEN_ESTIMATE_START_RATES, TokenFeatureBuckets, type AppError} from '@novel-master/core/common';
import type {SessionRunState, SessionRunStatus} from '@novel-master/core/model/session-run-state';
import type {SessionRunStateSettleInput} from '@novel-master/core/service/session-run-state';
import {CoreServices} from '@novel-master/core/registry';
import {SessionStreamUnitManager} from '@/lib/service/chat/impl/session-stream-unit-manager.service';
import {StreamTokenEstimator} from '@/lib/logic/chat/stream-token-estimator';
import {RUN_STATE_WRITETHROUGH_INTERVAL_MS, RUN_STATE_WRITETHROUGH_SLOW_INTERVAL_MS, RunStateWritethrough} from '@/lib/logic/chat/run-state-writethrough'
import {AgentFinishedNotification} from '@/lib/manager/agent-finished-notification.manager'

// 对象装配拍板②：manager 七个服务依赖改取值属性现取（手机端登记表），测试按槽位口径
// 填假件（fakeGet 读未填槽即抛）；agentActivity 走真核心行（beforeEach/afterEach 复位）。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));
import {fakeServices} from '../test-utils/fake-services';
import {UserInput} from '@novel-master/core/model/agent';

// R14：受理门禁/状态机/写通 coalescer/水合的真源收核心（session-run-unit.manager）。
// dist 直构真管理器 + 真 agent abort registry（与生产同款装配：共享泛化 registry +
// ABORT_KEY.agent 命名空间，run-agent-turn.service.ts:329 先例），喂同一份内存版
// store——T-U7/T-H 系列断言的节流/降频/settle 行语义/水合行恢复钉的还是真实现
// （manual-compaction.test 的 dist 直构先例）。
const {SessionRunUnitManager} = require('../../../packages/core/dist/internal/domain/manager/session-run-state/session-run-unit.manager.js') as {SessionRunUnitManager: new () => {canAcceptRun(sessionId: string): boolean; acceptRun(input: {sessionId: string; projectId: string}): void; markRunStarted(sessionId: string): void; recordRunState(state: SessionRunState): void; writeThroughRunState(state: SessionRunState): void; flushRunState(sessionId: string): void; settleRunState(input: SessionRunStateSettleInput): void; forgetRunState(sessionId: string): void; hydrateRunStates(): Promise<unknown>; writeFinalRate(sessionId: string, payload: unknown): void}};
const {AbortRegistry: CoreAbortRegistry} = require('../../../packages/core/dist/internal/domain/component/abort/abort-registry.js') as {AbortRegistry: new () => unknown};
const {createAgentAbortRegistry} = require('../../../packages/core/dist/internal/domain/component/abort/agent-abort-registry.js') as {createAgentAbortRegistry: (deps: Record<string, unknown>) => {has(sessionId: string): boolean; abort(sessionId: string): void}};

/** 时钟起点（fake timers 的 Date.now 从此起算，断言可精确）。 */
const CLOCK_START_MS = 1_000_000;

/** 测试用宽限销毁时长（短值，方便推进宽限到期断言）。 */
const TEST_SETTLED_GRACE_MS = 5_000;

/** 与实现同值的 settled 单元 LRU 上限（manager 模块私有的 8）。 */
const MAX_SETTLED_UNITS = 8;

/** 与单元实现同值的 ingress 合并窗口（32ms）。 */
const SESSION_STREAM_INGRESS_COALESCE_MS = 32;

/** 与单元实现同值的 apply 节拍（64ms）。 */
const SESSION_STREAM_APPLY_INTERVAL_MS = 64;

/** 与 manager 构造参数同形的 run 状态服务窄口（实现类型模块私有）。 */
interface TestRunStateStore {
    upsert(state: SessionRunState): Promise<Result<void, AppError>>;
    settle(input: SessionRunStateSettleInput): Promise<Result<void, AppError>>;
    listByStatuses(
        statuses: readonly SessionRunStatus[],
    ): Promise<Result<SessionRunState[], AppError>>;
}

/** 推过两段缓冲（32ms 合并 + 64ms apply）所需的全部时间。 */
function advanceStreamTimers(extraMs = 10): void {
    jest.advanceTimersByTime(
        SESSION_STREAM_INGRESS_COALESCE_MS +
            SESSION_STREAM_APPLY_INTERVAL_MS +
            extraMs,
    );
}

/** 统一记录的服务调用（跨类型保序，供水合/写通时序断言）。 */
interface StoreCall {
    readonly op: 'upsert' | 'settle' | 'list';
    readonly at: number;
    readonly sessionId?: string;
    readonly statuses?: readonly string[];
    /** upsert 落的行状态（settle 收口断言用：R14 起 settle = 核心 settleRunState 组 settled 行后 upsert 覆盖写）。 */
    readonly status?: SessionRunStatus;
}

/**
 * 内存版 run 状态服务（真实 upsert/settle/listByStatuses 语义），
 * 跨 manager 实例共享即模拟「重启后同服务数据」。
 */
function createFakeRunStateStore() {
    const rows = new Map<string, SessionRunState>();
    const calls: StoreCall[] = [];
    let failUpsert = false;
    const store: TestRunStateStore = {
        async upsert(state) {
            calls.push({op: 'upsert', at: Date.now(), sessionId: state.sessionId, status: state.status});
            if (failUpsert) {
                throw new Error('db closed');
            }
            rows.set(state.sessionId, {...state});
            return Result.ok(undefined);
        },
        async settle(input) {
            calls.push({op: 'settle', at: Date.now(), sessionId: input.sessionId});
            if (failUpsert) {
                throw new Error('db closed');
            }
            const previous = rows.get(input.sessionId);
            rows.set(input.sessionId, {
                sessionId: input.sessionId,
                projectId: input.projectId,
                runId: input.runId,
                status: 'settled',
                startedAtMs: input.startedAtMs,
                textChars: input.textChars,
                thinkingChars: input.thinkingChars,
                completionTokens: input.completionTokens,
                tokenSource: input.tokenSource,
                // settle 服务端语义：partial 三字段清空、metrics 保留。
                partialText: null,
                partialThinking: null,
                pendingChildrenJson: null,
                updatedAtMs: input.updatedAtMs,
                ...(previous == null ? {} : {projectId: previous.projectId}),
            });
            return Result.ok(undefined);
        },
        async listByStatuses(statuses) {
            calls.push({
                op: 'list',
                at: Date.now(),
                statuses: [...statuses],
            });
            const rowsByStatus = [...rows.values()]
                .filter(row => (statuses as readonly string[]).includes(row.status))
                .sort((a, b) => (a.sessionId < b.sessionId ? -1 : 1))
                .map(row => ({...row}));
            return Result.ok(rowsByStatus);
        },
    };
    return {
        store,
        rows,
        calls,
        upsertCallsFor(sessionId: string): number {
            return calls.filter(
                call => call.op === 'upsert' && call.sessionId === sessionId,
            ).length;
        },
        /** settled 行覆盖写计数（R14：settle 收口 = 核心 settleRunState 组 settled 行后 upsert，store.settle 直调通道退役）。 */
        settledUpsertsFor(sessionId: string): number {
            return calls.filter(
                call => call.op === 'upsert' && call.sessionId === sessionId && call.status === 'settled',
            ).length;
        },
        lastUpsertFor(sessionId: string): SessionRunState | undefined {
            const found = [...rows.values()].find(
                row => row.sessionId === sessionId,
            );
            return found == null ? undefined : {...found};
        },
        /** 预置一行（水合场景造数）。 */
        seed(row: SessionRunState): void {
            rows.set(row.sessionId, {...row});
        },
        /** 让 upsert/settle 拒绝（dispose 吞错场景）。 */
        setFailUpsert(value: boolean): void {
            failUpsert = value;
        },
    };
}

function createHarness(options?: {
    readonly runStateStore?: TestRunStateStore;
    /**
   * 水合让步点注入（Step 2 分片测试面）：缺省同步 mock（fake timers 下
   * await hydrate() 不挂死）；T-H1/H2/H3 传计数/插队/dispose 变体。
   */
    readonly yieldQuantum?: () => Promise<void>;
}) {
    const eventBus = new SimpleEventBus();
    // R14：受理/状态机/写通/水合真源在核心 SessionRunUnitManager（dist 直构，见文件头），
    // 喂本用例的内存版 store；runRepository 按 AgentTurnService 的成员名做同参适配
    // （isSessionRunActive/cancelRun 走真 agent abort registry，与生产装配同源语义）。
    if (options?.runStateStore == null) {
        throw new Error('持久化接线 harness 必须注入 runStateStore（核心管理器的持久层窄口）');
    }
    const sharedAbortRegistry = new CoreAbortRegistry();
    const agentAbortRegistry = createAgentAbortRegistry({registry: sharedAbortRegistry, key: ABORT_KEY.agent, fromController: (controller: AbortController) => AbortScopeFactory.fromController(controller)});
    // R14 后核心管理器零构造参数，持久层/门禁/速率读回改 CoreContainer 内部行现取
    // （sessionRunState / agentTurn.isSessionRunActive / streamMetricsRepository）：按 core 测试
    // fresh-core registerInternalRow 先例（同一引擎实例、register 只盖同名）登记假件——
    // sessionRunState 给本用例的内存 store；agentTurn 只露 isSessionRunActive，读同一份共享
    // abort registry（与下方 mobile runRepository 适配器同源，生产装配同语义）；
    // streamMetricsRepository 给空读写假件（速率段缺失即省略，走「快照缺失」分支）。
    const registerInternalRow = (name: string, value: unknown): void => (CoreServices as unknown as {register(name: PropertyKey, value: unknown): void}).register(name, value);
    registerInternalRow('sessionRunStateService', options.runStateStore);
    registerInternalRow('agentTurnService', {isSessionRunActive: (sessionId: string) => agentAbortRegistry.has(sessionId)});
    registerInternalRow('streamMetricsRepository', {
        query: async () => ({ok: true as const, value: null}),
        save: async () => ({ok: true as const, value: undefined}),
        clear: async () => ({ok: true as const, value: undefined}),
    });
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
    const runAgentTurn = jest.fn(
        async (_runtime: unknown, _scope: unknown, _content: string) => undefined,
    );
    // 七个服务依赖填槽：eventBus/runRepository/sessions/projects 假件原样入槽；
    // agentRunManager 槽包 {run: runAgentTurn}（run 调用参数原样进 mock，断言面不变）；
    // messages 读口已收敛 queryByParams 单口，回 Result 空集（本套用例不触消息面，只挡建单元时的引用）。
    fakeServices('eventBus', eventBus);
    fakeServices('runRepository', runRepository);
    fakeServices('sessions', sessions);
    fakeServices('projects', projects);
    fakeServices('messages', {queryByParams: jest.fn(async () => ({ok: true as const, value: [] as unknown[]}))});
    fakeServices('agentTurn', {run: runAgentTurn});
    fakeServices('notifications', {registerTapHandling: jest.fn(() => jest.fn()), navigateToChatTab: jest.fn(), startKeepAliveService: jest.fn(async () => undefined), stopKeepAliveService: jest.fn(async () => undefined), notifyRunFinished: jest.fn(async () => undefined)} as never);
    fakeServices('streamUnitTuning', {settledGraceMs: TEST_SETTLED_GRACE_MS, yieldQuantum: options?.yieldQuantum ?? (async () => undefined)} as never);
    fakeServices('tokenEstimatorFactory', {createForSession: () => StreamTokenEstimator.create(TOKEN_ESTIMATE_START_RATES)});
    const manager = new SessionStreamUnitManager();
    return {eventBus, runRepository, sessions, projects, runAgentTurn, manager};
}

function publishStarted(
    eventBus: SimpleEventBus,
    sessionId: string,
    runId: string,
): void {
    eventBus.publish(EVENT_AGENT_RUN_STARTED, {
        sessionId,
        projectId: 'p',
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

/** 受理 + RUN_STARTED 回填（runAgentTurn 挂起，防 finally 兜底干扰）。 */
function startRunningRun(
    h: ReturnType<typeof createHarness>,
    sessionId: string,
    runId: string,
): void {
    h.runAgentTurn.mockImplementation(() => new Promise(() => undefined));
    expect(h.manager.startRun(sessionId, 'p', new UserInput('hi')).ok).toBe(true);
    publishStarted(h.eventBus, sessionId, runId);
}

/** 构造一行 run_state（部分字段可覆盖）。 */
function makeRow(
    sessionId: string,
    projectId: string,
    overrides: Partial<SessionRunState> = {},
): SessionRunState {
    return {
        sessionId,
        projectId,
        runId: `run-${sessionId}`,
        status: 'running',
        startedAtMs: 2_000,
        textChars: 0,
        thinkingChars: 0,
        completionTokens: 0,
        tokenSource: 'heuristic',
        partialText: null,
        partialThinking: null,
        pendingChildrenJson: null,
        updatedAtMs: 3_000,
        ...overrides,
    };
}

describe('run-state-writethrough（coalescer 三态）', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        jest.setSystemTime(CLOCK_START_MS);
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it('节流合并：窗口内多次 append 只一次写，落盘为最新快照；窗口滚动后再写', () => {
        const write = jest.fn(async (_state: SessionRunState) => undefined);
        const wt = RunStateWritethrough.create(write);

        wt.append(makeRow('s', 'p', {textChars: 1, partialText: 'a'}));
        wt.append(makeRow('s', 'p', {textChars: 2, partialText: 'ab'}));
        wt.append(makeRow('s', 'p', {textChars: 3, partialText: 'abc'}));
        // 窗口内不写
        jest.advanceTimersByTime(RUN_STATE_WRITETHROUGH_INTERVAL_MS - 1);
        expect(write).not.toHaveBeenCalled();
        expect(wt.hasPending()).toBe(true);

        // 窗口到期 → 一次写，内容是最后一次 append 的快照
        jest.advanceTimersByTime(1);
        expect(write).toHaveBeenCalledTimes(1);
        expect(write.mock.calls[0][0]).toEqual(
            expect.objectContaining({textChars: 3, partialText: 'abc'}),
        );
        expect(wt.hasPending()).toBe(false);

        // 无新数据不再写；新数据重新开窗
        jest.advanceTimersByTime(RUN_STATE_WRITETHROUGH_INTERVAL_MS * 4);
        expect(write).toHaveBeenCalledTimes(1);
        wt.append(makeRow('s', 'p', {textChars: 4, partialText: 'abcd'}));
        jest.advanceTimersByTime(RUN_STATE_WRITETHROUGH_INTERVAL_MS);
        expect(write).toHaveBeenCalledTimes(2);
        expect(write.mock.calls[1][0]).toEqual(
            expect.objectContaining({textChars: 4, partialText: 'abcd'}),
        );
    });

    it('flush：同步发起写并清 pending（定时器不再触发第二次）；空 pending no-op', () => {
        const write = jest.fn(async (_state: SessionRunState) => undefined);
        const wt = RunStateWritethrough.create(write);

        wt.append(makeRow('s', 'p', {partialText: 'x'}));
        wt.flush();
        // 同步发起——不依赖任何时间推进
        expect(write).toHaveBeenCalledTimes(1);
        expect(write.mock.calls[0][0]).toEqual(
            expect.objectContaining({partialText: 'x'}),
        );
        expect(wt.hasPending()).toBe(false);

        // 定时器已取消：推进整个窗口不再有第二次写
        jest.advanceTimersByTime(RUN_STATE_WRITETHROUGH_SLOW_INTERVAL_MS * 2);
        expect(write).toHaveBeenCalledTimes(1);

        // 空 pending 的 flush 不产生写
        wt.flush();
        expect(write).toHaveBeenCalledTimes(1);
    });

    it('dispose：丢弃未写数据，此后 append/flush 均为僵尸 no-op（防旧写覆盖新行）', () => {
        const write = jest.fn(async (_state: SessionRunState) => undefined);
        const wt = RunStateWritethrough.create(write);

        wt.append(makeRow('s', 'p', {partialText: '将丢弃'}));
        wt.dispose();
        expect(wt.isDisposed()).toBe(true);
        expect(write).not.toHaveBeenCalled();

        wt.flush(); // dispose 后 flush 不复活
        wt.append(makeRow('s', 'p', {partialText: '僵尸写'}));
        jest.advanceTimersByTime(RUN_STATE_WRITETHROUGH_SLOW_INTERVAL_MS * 2);
        expect(write).not.toHaveBeenCalled();
        expect(wt.hasPending()).toBe(false);
    });

    it('大载荷降频：单次载荷超阈值改用 1s 慢档（防写放大），载荷回落后恢复快档', () => {
        const write = jest.fn(async () => undefined);
        const wt = RunStateWritethrough.create(write, {largePayloadChars: 1_000});

        // 小载荷 → 快档
        wt.append(makeRow('s', 'p', {partialText: '小'}));
        jest.advanceTimersByTime(RUN_STATE_WRITETHROUGH_INTERVAL_MS - 1);
        // 窗口内来了大载荷 → 升档重排：原快档到期点不写
        wt.append(
            makeRow('s', 'p', {partialText: '大'.repeat(1_001), textChars: 1_001}),
        );
        jest.advanceTimersByTime(1);
        expect(write).not.toHaveBeenCalled();
        // 慢档 1s 到期才写（重排自大载荷 append 时刻起算）
        jest.advanceTimersByTime(RUN_STATE_WRITETHROUGH_SLOW_INTERVAL_MS - 2);
        expect(write).not.toHaveBeenCalled();
        jest.advanceTimersByTime(1);
        expect(write).toHaveBeenCalledTimes(1);

        // 载荷回落 → 下一轮恢复快档
        wt.append(makeRow('s', 'p', {partialText: '又小了'}));
        jest.advanceTimersByTime(RUN_STATE_WRITETHROUGH_INTERVAL_MS);
        expect(write).toHaveBeenCalledTimes(2);
    });

    it('写失败吞错：write 拒绝不外抛、不产生 unhandled rejection', async () => {
        const write = jest.fn(async () => {
            throw new Error('db closed');
        });
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        const wt = RunStateWritethrough.create(write);

        wt.append(makeRow('s', 'p', {partialText: 'x'}));
        wt.flush();
        wt.append(makeRow('s', 'p', {partialText: 'y'}));
        jest.advanceTimersByTime(RUN_STATE_WRITETHROUGH_INTERVAL_MS);
        // 冲掉微任务，确认 catch 路径收敛（无 unhandled rejection 即通过）
        await Promise.resolve();
        expect(write).toHaveBeenCalledTimes(2);
        errorSpy.mockRestore();
    });
});

describe('SessionStreamUnitManager 持久化接线（T-U7 / T-U12 / dispose）', () => {
    beforeEach(() => {
        CoreServices.get('agentActivityService').decrement();
        jest.clearAllMocks();
        new AgentFinishedNotification().resetKeepAliveStateForTests();
        jest.useFakeTimers();
        jest.setSystemTime(CLOCK_START_MS);
    });

    afterEach(() => {
        jest.useRealTimers();
        CoreServices.get('agentActivityService').decrement();
        new AgentFinishedNotification().resetKeepAliveStateForTests();
    });

    it('T-U7: 写通节流合并——250ms 内多次 delta 只一次 upsert，落盘为最后一次 append 的快照', async () => {
        const fake = createFakeRunStateStore();
        const h = createHarness({runStateStore: fake.store});
        await h.manager.hydrate();

        startRunningRun(h, 'a', 'r1');
        // 受理 starting 行 + RUN_STARTED running 行（一次性直写）
        expect(fake.upsertCallsFor('a')).toBe(2);
        expect(fake.lastUpsertFor('a')).toEqual(
            expect.objectContaining({status: 'running', runId: 'r1'}),
        );

        // 同窗口 3 次 delta → 3 次 append、1 次 upsert（快照为最后一次 append
        // 时刻：partial 尚未 apply（64ms 节拍）、指标事件即归账）
        publishTextDelta(h.eventBus, 'a', 'r1', 'Hello ');
        publishTextDelta(h.eventBus, 'a', 'r1', 'world');
        publishTextDelta(h.eventBus, 'a', 'r1', '!');
        jest.advanceTimersByTime(RUN_STATE_WRITETHROUGH_INTERVAL_MS - 1);
        expect(fake.upsertCallsFor('a')).toBe(2);
        jest.advanceTimersByTime(1);
        expect(fake.upsertCallsFor('a')).toBe(3);
        expect(fake.lastUpsertFor('a')).toEqual(
            expect.objectContaining({
                status: 'running',
                textChars: 12,
                partialText: null, // append 时刻 partial 未 apply，空值存 null
            }),
        );

        // 后续 delta（apply 已就位）→ 新窗口写带 partial 的快照
        publishTextDelta(h.eventBus, 'a', 'r1', ' tail');
        jest.advanceTimersByTime(RUN_STATE_WRITETHROUGH_INTERVAL_MS);
        expect(fake.upsertCallsFor('a')).toBe(4);
        expect(fake.lastUpsertFor('a')).toEqual(
            expect.objectContaining({
                textChars: 17,
                partialText: 'Hello world!',
            }),
        );

        // 无新数据不再写
        jest.advanceTimersByTime(RUN_STATE_WRITETHROUGH_SLOW_INTERVAL_MS * 2);
        expect(fake.upsertCallsFor('a')).toBe(4);
    });

    it('T-U7: step 边界立即刷——STEP_COMMITTED 同步落盘 step 边界快照（partial 已清零）', async () => {
        const fake = createFakeRunStateStore();
        const h = createHarness({runStateStore: fake.store});
        await h.manager.hydrate();

        startRunningRun(h, 'a', 'r1');
        publishTextDelta(h.eventBus, 'a', 'r1', 'step1');
        // partial 就位（32+64ms），写通窗口（250ms）尚未到期
        advanceStreamTimers(0);
        publishTextDelta(h.eventBus, 'a', 'r1', '更多');
        expect(fake.upsertCallsFor('a')).toBe(2);

        // step 边界：不推进任何时间，同步产生一次 upsert
        publishStepCommitted(h.eventBus, 'a', 'r1');
        expect(fake.upsertCallsFor('a')).toBe(3);
        expect(fake.lastUpsertFor('a')).toEqual(
            expect.objectContaining({
                status: 'running',
                textChars: 7,
                // handleStepCommitted 已清 partial，append 的新快照落的是边界状态
                partialText: null,
                partialThinking: null,
                pendingChildrenJson: null,
            }),
        );

        // flush 后 pending 空：推进再长时间无重复写
        jest.advanceTimersByTime(RUN_STATE_WRITETHROUGH_SLOW_INTERVAL_MS * 2);
        expect(fake.upsertCallsFor('a')).toBe(3);
    });

    it('T-U7: 大载荷降频——快照超过 1MB 后写通改用 1s 档', async () => {
        const fake = createFakeRunStateStore();
        const h = createHarness({runStateStore: fake.store});
        await h.manager.hydrate();

        startRunningRun(h, 'a', 'r1');
        // 两轮 delta+apply 让 partial 超过 1MB，再发一次 delta 触发 append
        publishTextDelta(h.eventBus, 'a', 'r1', 'x'.repeat(600_000));
        advanceStreamTimers(0);
        publishTextDelta(h.eventBus, 'a', 'r1', 'y'.repeat(600_000));
        advanceStreamTimers(0);
        expect(h.manager.snapshot('a')?.partialText.length).toBeGreaterThan(
            1_000_000,
        );
        publishTextDelta(h.eventBus, 'a', 'r1', 'z');

        // 250ms 快档到期不写（已升 1s 慢档）
        jest.advanceTimersByTime(RUN_STATE_WRITETHROUGH_INTERVAL_MS);
        expect(fake.upsertCallsFor('a')).toBe(2);
        // 1s 慢档到期写一次
        jest.advanceTimersByTime(
            RUN_STATE_WRITETHROUGH_SLOW_INTERVAL_MS -
                RUN_STATE_WRITETHROUGH_INTERVAL_MS,
        );
        expect(fake.upsertCallsFor('a')).toBe(3);
        expect(fake.lastUpsertFor('a')?.partialText?.length).toBeGreaterThan(
            1_000_000,
        );
    });

    it('T-U7: 水合建 interrupted 单元——partial/指标/链接/startedAtMs 全恢复、无 coalescer（陈旧 delta 不产生持久层写）', async () => {
        const fake = createFakeRunStateStore();
        fake.seed(
            makeRow('s1', 'p', {
                runId: 'run-old',
                startedAtMs: 2_000,
                textChars: 123,
                thinkingChars: 45,
                completionTokens: 88,
                tokenSource: 'usage',
                partialText: '中断正文',
                partialThinking: '中断思考',
                pendingChildrenJson: '["c1","c2"]',
                updatedAtMs: 5_000,
            }),
        );
        fake.seed(makeRow('s2', 'p', {status: 'starting', runId: ''}));

        const h = createHarness({runStateStore: fake.store});
        // 构造已自动 kick 水合：完成前投影恒 null（既有语义）
        expect(h.manager.isHydrated()).toBe(false);
        expect(h.manager.snapshot('s1')).toBe(null);
        await h.manager.hydrate();
        expect(h.manager.isHydrated()).toBe(true);

        const snap = h.manager.snapshot('s1');
        expect(snap).toEqual(
            expect.objectContaining({
                status: 'interrupted',
                runId: 'run-old',
                startedAtMs: 2_000,
                settledAtMs: 5_000,
                partialText: '中断正文',
                partialThinking: '中断思考',
                metrics: {
                    textChars: 123,
                    thinkingChars: 45,
                    // T-M6：中断现场 token 数与 source 随水合恢复（token 不归零）
                    completionTokens: 88,
                    tokenSource: 'usage',
                },
                pendingChildren: ['c1', 'c2'],
            }),
        );
        // starting 行同样建 interrupted 单元（受理空窗内被杀的 run）
        expect(h.manager.snapshot('s2')).toEqual(
            expect.objectContaining({status: 'interrupted', runId: ''}),
        );
        expect(h.manager.unitCount()).toBe(2);

        // 无 coalescer：陈旧 delta（runId 匹配旧 run）不生效、不产生写
        publishTextDelta(h.eventBus, 's1', 'run-old', '迟到的 delta');
        jest.advanceTimersByTime(RUN_STATE_WRITETHROUGH_SLOW_INTERVAL_MS * 2);
        expect(fake.upsertCallsFor('s1')).toBe(0);
        expect(h.manager.snapshot('s1')?.partialText).toBe('中断正文');
    });

    it('T-U7: 正常收尾——settle 落库（partial 清空 metrics 保留）+ settled 投影更新且不随宽限销毁清除', async () => {
        const fake = createFakeRunStateStore();
        const h = createHarness({runStateStore: fake.store});
        await h.manager.hydrate();

        startRunningRun(h, 'a', 'r1');
        publishTextDelta(h.eventBus, 'a', 'r1', '正文');
        h.eventBus.publish(EVENT_AGENT_STREAM_THINKING_DELTA, {
            sessionId: 'a',
            runId: 'r1',
            text: '思考',
        });
        publishFinished(h.eventBus, 'a', 'r1');

        // settle 落库：metrics 保留、partial 三字段由服务端清空
        // （R14：settle 收口 = 核心 settleRunState 组 settled 行后 upsert 覆盖写）
        expect(fake.settledUpsertsFor('a')).toBe(1);
        const settledRow = fake.lastUpsertFor('a');
        expect(settledRow).toEqual(
            expect.objectContaining({
                status: 'settled',
                runId: 'r1',
                textChars: 2,
                thinkingChars: 2,
                partialText: null,
                partialThinking: null,
                pendingChildrenJson: null,
            }),
        );

        // settled 投影：metrics + settledAtMs + elapsedMs（「上次生成」）
        const projection = h.manager.getSettledProjection('a');
        expect(projection).not.toBe(null);
        expect(projection?.metrics).toEqual({
            textChars: 2,
            thinkingChars: 2,
            // 起点权重估算：正文 2 汉字 + 思考 2 汉字 = 3.7476
            completionTokens: TokenFeatureBuckets.estimateRaw('正文', TOKEN_ESTIMATE_START_RATES) + TokenFeatureBuckets.estimateRaw('思考', TOKEN_ESTIMATE_START_RATES),
            tokenSource: 'heuristic',
        });
        expect(projection?.settledAtMs).toBeGreaterThanOrEqual(CLOCK_START_MS);
        expect(projection?.elapsedMs).toBeGreaterThanOrEqual(0);

        // 收尾后无残留写通：coalescer 已 dispose，推进 + 陈旧 delta 都不再写
        publishTextDelta(h.eventBus, 'a', 'r1', '僵尸');
        jest.advanceTimersByTime(RUN_STATE_WRITETHROUGH_SLOW_INTERVAL_MS * 2);
        expect(fake.upsertCallsFor('a')).toBe(3); // starting + running + settle 行（settle 也是一次 upsert）
        expect(fake.settledUpsertsFor('a')).toBe(1);

        // 宽限到期单元销毁（snapshot 归 null），settled 投影常驻不随清除
        jest.advanceTimersByTime(TEST_SETTLED_GRACE_MS + 100);
        expect(h.manager.snapshot('a')).toBe(null);
        expect(h.manager.getSettledProjection('a')).toEqual(projection);
    });

    it('T-U7: 重启场景——新 manager 实例 + 同服务数据，settled 投影回填可读「上次生成」', async () => {
        const fake = createFakeRunStateStore();
        const first = createHarness({runStateStore: fake.store});
        await first.manager.hydrate();
        startRunningRun(first, 'a', 'r1');
        jest.advanceTimersByTime(10_000);
        publishFinished(first.eventBus, 'a', 'r1');
        const settledInFirst = first.manager.getSettledProjection('a');
        expect(settledInFirst).not.toBe(null);
        first.manager.dispose();

        // 「重启」：新 manager 实例接同一份服务数据
        const second = createHarness({runStateStore: fake.store});
        await second.manager.hydrate();
        const restored = second.manager.getSettledProjection('a');
        expect(restored).toEqual(settledInFirst);
        // 无 starting/running 行 → 不建单元（settled 不复活为 interrupted）
        expect(second.manager.unitCount()).toBe(0);
        expect(second.manager.snapshot('a')).toBe(null);
        // GWT-7 数据源侧前提锁（2026-09-30 真机实录）：重启后 session_run_state
        // 只有 settled 行时，两个徽标数据源都必须是空的——会话列表「 · 活跃中」
        // meta 由 activeSessionIds 驱动，settled 行若被误建成 starting/running
        // 单元（或 settled 行误复活成 interrupted），重启后徽标就会凭空出现。
        expect(second.manager.activeSessionIds()).toEqual([]);
        expect(new Set(second.manager.interruptedSessionIds())).toEqual(new Set());
        expect(second.manager.hasActiveRun('a')).toBe(false);
    });

    it('T-U12 完整版: interrupted 单元上 startRun——门禁不阻塞、替换吸收、无双单元、指标按新 run 重置、无旧写覆盖新行', async () => {
        const fake = createFakeRunStateStore();
        fake.seed(
            makeRow('s1', 'p', {
                runId: 'run-old',
                textChars: 123,
                thinkingChars: 45,
                partialText: '旧 run 的中断现场',
                pendingChildrenJson: '["c1"]',
                updatedAtMs: 5_000,
            }),
        );
        const h = createHarness({runStateStore: fake.store});
        await h.manager.hydrate();
        expect(h.manager.snapshot('s1')?.status).toBe('interrupted');
        const hydrateReadIndex = fake.calls.length;

        // 旧 run 已死：startRun 门禁不阻塞（interrupted 不算 active）
        h.runAgentTurn.mockImplementation(() => new Promise(() => undefined));
        const result = h.manager.startRun('s1', 'p', new UserInput('再试一次'));
        expect(result.ok).toBe(true);

        // 替换吸收：无双单元并存；新单元 starting、指标/partial/链接按新 run 重置
        expect(h.manager.unitCount()).toBe(1);
        expect(h.manager.snapshot('s1')).toEqual(
            expect.objectContaining({
                status: 'starting',
                runId: null,
                metrics: {
                    textChars: 0,
                    thinkingChars: 0,
                    completionTokens: 0,
                    tokenSource: 'heuristic',
                },
                partialText: '',
                pendingChildren: [],
            }),
        );

        // 无旧写覆盖新行：水合读之后、s1 的第一条写就是新 run 的 starting 行
        const firstS1Write = fake.calls
            .slice(hydrateReadIndex)
            .find(call => call.sessionId === 's1');
        expect(firstS1Write?.op).toBe('upsert');
        expect(fake.lastUpsertFor('s1')).toEqual(
            expect.objectContaining({status: 'starting', runId: ''}),
        );

        // 新 run 正常推进：RUN_STARTED 覆盖为新 runId，写通照常工作
        publishStarted(h.eventBus, 's1', 'run-new');
        publishTextDelta(h.eventBus, 's1', 'run-new', '新内容');
        jest.advanceTimersByTime(RUN_STATE_WRITETHROUGH_INTERVAL_MS);
        expect(fake.lastUpsertFor('s1')).toEqual(
            expect.objectContaining({
                status: 'running',
                runId: 'run-new',
                textChars: 3,
            }),
        );
        // 旧 runId 的陈旧 delta 不进新单元（不写、不累积）
        publishTextDelta(h.eventBus, 's1', 'run-old', '旧写不得覆盖');
        jest.advanceTimersByTime(RUN_STATE_WRITETHROUGH_SLOW_INTERVAL_MS);
        expect(fake.lastUpsertFor('s1')?.runId).toBe('run-new');
    });

    it('dispose: 在途写通归核心（R14）——窗口定时器自然到期补落一次盘，迟到的 delta 不再进管线', async () => {
        const fake = createFakeRunStateStore();
        const h = createHarness({runStateStore: fake.store});
        await h.manager.hydrate();
        startRunningRun(h, 'a', 'r1');
        publishTextDelta(h.eventBus, 'a', 'r1', '崩溃前最后的内容');
        advanceStreamTimers(0); // partial 就位
        publishTextDelta(h.eventBus, 'a', 'r1', '+尾部');
        const writesBefore = fake.upsertCallsFor('a');

        // R14 后端上 dispose 不再同步 flush 在途 coalescer（写通兜底收口核心，
        // 端上不再持写通表）；核心侧在途窗口的定时器随后自然到期，把已 append
        // 的最后快照补落一次盘——「行留 running + partial 采样落盘，供水合恢复
        // 中断现场」的口径不变，只是落盘时机从 dispose 同步改为窗口到期。
        h.manager.dispose();
        jest.advanceTimersByTime(RUN_STATE_WRITETHROUGH_INTERVAL_MS);
        const writesAfterFlush = fake.upsertCallsFor('a');
        expect(writesAfterFlush).toBe(writesBefore + 1);
        expect(fake.lastUpsertFor('a')).toEqual(
            expect.objectContaining({
                status: 'running',
                runId: 'r1',
                // append 时刻 partial 已含「崩溃前最后的内容」（尾部 64ms 未及，
                // 写通是采样语义，尾部允许丢失）
                partialText: '崩溃前最后的内容',
            }),
        );

        // dispose 后迟到的 delta 不再进管线（订阅已撤）：推进再久也无新写
        publishTextDelta(h.eventBus, 'a', 'r1', '迟到的');
        jest.advanceTimersByTime(RUN_STATE_WRITETHROUGH_SLOW_INTERVAL_MS * 2);
        expect(fake.upsertCallsFor('a')).toBe(writesAfterFlush);
    });

    it('dispose: flush 失败吞错不阻塞（连接可能已关）', async () => {
        const fake = createFakeRunStateStore();
        fake.setFailUpsert(true);
        const h = createHarness({runStateStore: fake.store});
        await h.manager.hydrate();
        startRunningRun(h, 'a', 'r1');
        publishTextDelta(h.eventBus, 'a', 'r1', 'x');

        expect(() => h.manager.dispose()).not.toThrow();
        // 冲微任务确认 catch 收敛（无 unhandled rejection 即通过）
        await Promise.resolve();
        expect(CoreServices.get('agentActivityService').isActive()).toBe(false);
    });

    it('forgetSession: 销毁单元 + 清 settled 投影（供会话删除链路调用）', async () => {
        const fake = createFakeRunStateStore();
        const h = createHarness({runStateStore: fake.store});
        await h.manager.hydrate();
        startRunningRun(h, 'a', 'r1');
        publishFinished(h.eventBus, 'a', 'r1');
        expect(h.manager.getSettledProjection('a')).not.toBe(null);

        h.manager.forgetSession('a');

        expect(h.manager.unitCount()).toBe(0);
        expect(h.manager.snapshot('a')).toBe(null);
        expect(h.manager.getSettledProjection('a')).toBe(null);
        // 幂等：再次遗忘 no-op
        expect(() => h.manager.forgetSession('a')).not.toThrow();
    });

    it('forgetSession: 活跃单元被遗忘时同步 decrement，refcount 不泄漏', async () => {
        const fake = createFakeRunStateStore();
        const h = createHarness({runStateStore: fake.store});
        await h.manager.hydrate();
        startRunningRun(h, 'a', 'r1');
        expect(CoreServices.get('agentActivityService').isActive()).toBe(true);

        h.manager.forgetSession('a');
        expect(CoreServices.get('agentActivityService').isActive()).toBe(false);
        // 后续 FINISHED（run 实际由 core 侧终止）无单元不 decrement，防负
        publishFinished(h.eventBus, 'a', 'r1');
        expect(CoreServices.get('agentActivityService').isActive()).toBe(false);
    });

    it('settled 投影被同会话新 run 收尾覆盖（不累积旧值）', async () => {
        const fake = createFakeRunStateStore();
        const h = createHarness({runStateStore: fake.store});
        await h.manager.hydrate();

        startRunningRun(h, 'a', 'r1');
        publishTextDelta(h.eventBus, 'a', 'r1', 'first');
        publishFinished(h.eventBus, 'a', 'r1');
        expect(h.manager.getSettledProjection('a')?.metrics.textChars).toBe(5);

        // 新 run（旧单元宽限中被替换吸收）收尾覆盖投影
        jest.advanceTimersByTime(1_000);
        startRunningRun(h, 'a', 'r2');
        publishTextDelta(h.eventBus, 'a', 'r2', 'second-run');
        publishFinished(h.eventBus, 'a', 'r2');
        const projection = h.manager.getSettledProjection('a');
        expect(projection?.metrics.textChars).toBe(10);
        expect(projection?.metrics).toEqual({
            textChars: 10,
            thinkingChars: 0,
            completionTokens: TokenFeatureBuckets.estimateRaw('second-run', TOKEN_ESTIMATE_START_RATES),
            tokenSource: 'heuristic',
        });
    });

    it('水合期间已被新 startRun 受理的会话跳过 adopt（新 run 优先于陈旧行）', async () => {
        const fake = createFakeRunStateStore();
        fake.seed(makeRow('s1', 'p', {partialText: '陈旧现场'}));
        const h = createHarness({runStateStore: fake.store});
        // 构造已 kick 水合（微任务在途），水合完成前先受理新 run
        h.runAgentTurn.mockImplementation(() => new Promise(() => undefined));
        expect(h.manager.startRun('s1', 'p', new UserInput('新 run')).ok).toBe(true);
        await h.manager.hydrate();

        // 新 run 单元保留（starting），未被陈旧行覆盖成 interrupted
        expect(h.manager.unitCount()).toBe(1);
        expect(h.manager.snapshot('s1')).toEqual(
            expect.objectContaining({status: 'starting'}),
        );
        expect(fake.lastUpsertFor('s1')).toEqual(
            expect.objectContaining({status: 'starting'}),
        );
    });

    it('LRU 上限约束水合 interrupted 单元（超限淘汰最旧，settled 投影不受影响）', async () => {
        const fake = createFakeRunStateStore();
        for (let i = 0; i < MAX_SETTLED_UNITS + 2; i += 1) {
            fake.seed(
                makeRow(`s${i}`, 'p', {
                    updatedAtMs: 10_000 + i, // settledAtMs 单调，淘汰从旧到新
                }),
            );
        }
        fake.seed(
            makeRow('done', 'p', {
                status: 'settled',
                textChars: 7,
                updatedAtMs: 99_000,
            }),
        );
        const h = createHarness({runStateStore: fake.store});
        await h.manager.hydrate();

        expect(h.manager.unitCount()).toBe(MAX_SETTLED_UNITS);
        // 最旧的 s0/s1 被淘汰、最新的还在
        expect(h.manager.snapshot('s0')).toBe(null);
        expect(h.manager.snapshot('s1')).toBe(null);
        expect(h.manager.snapshot(`s${MAX_SETTLED_UNITS + 1}`)).toEqual(
            expect.objectContaining({status: 'interrupted'}),
        );
        // settled 投影独立于单元生命周期，不受 LRU 影响
        expect(h.manager.getSettledProjection('done')?.metrics.textChars).toBe(7);
    });

    it('T-H1: 水合全有或全无——分片让步期间 snapshot 恒 null，markHydrated 后全量可读', async () => {
        const fake = createFakeRunStateStore();
        for (let i = 1; i <= 3; i += 1) {
            fake.seed(makeRow(`s${i}`, 'p', {partialText: `现场-${i}`}));
        }
        fake.seed(makeRow('done', 'p', {status: 'settled', textChars: 9}));

        let yieldCount = 0;
        const snapshotsAtYield: unknown[] = [];
        let h!: ReturnType<typeof createHarness>;
        h = createHarness({
            runStateStore: fake.store,
            yieldQuantum: async () => {
                yieldCount += 1;
                // 让步点观察：分片进行中（含 active 行已 adopt、settled 回填进行时），
                // 水合未完成——单元投影必须恒 null，不提前 expose
                snapshotsAtYield.push(
                    h.manager.snapshot('s1'),
                    h.manager.snapshot('s2'),
                    h.manager.snapshot('s3'),
                    h.manager.snapshot('done'),
                );
            },
        });
        await h.manager.hydrate();

        // 3 行 active + 1 行 settled，逐行各一个让步点（分片确实发生）
        expect(yieldCount).toBe(4);
        expect(snapshotsAtYield.every(snapshot => snapshot === null)).toBe(true);
        // markHydrated 后全量可读（时机与行为不变：分片只拉长耗时）
        expect(h.manager.isHydrated()).toBe(true);
        for (let i = 1; i <= 3; i += 1) {
            expect(h.manager.snapshot(`s${i}`)).toEqual(
                expect.objectContaining({status: 'interrupted', partialText: `现场-${i}`}),
            );
        }
        expect(h.manager.getSettledProjection('done')?.metrics.textChars).toBe(9);
    });

    it('T-H2: 分片让步可插队——水合期间插入的同步任务在让步点执行，早于后续行落地', async () => {
        const fake = createFakeRunStateStore();
        for (let i = 1; i <= 3; i += 1) {
            fake.seed(makeRow(`s${i}`, 'p'));
        }
        const taskObservations: Array<{
            readonly unitCount: number;
            readonly hydrated: boolean;
        }> = [];
        const pendingTasks: Array<() => void> = [];
        let h!: ReturnType<typeof createHarness>;
        h = createHarness({
            runStateStore: fake.store,
            yieldQuantum: async () => {
                // 让步点：忙期排队的同步任务（模拟用户交互响应）此刻执行，
                // 不被长循环饿死
                const tasks = pendingTasks.splice(0);
                for (const task of tasks) {
                    task();
                }
            },
        });
        // 水合发起后（构造已 kick、完成前）插入同步任务
        pendingTasks.push(() => {
            taskObservations.push({
                unitCount: h.manager.unitCount(),
                hydrated: h.manager.isHydrated(),
            });
        });
        await h.manager.hydrate();

        // 任务在首个让步点被执行（早于任何行 adopt），未被水合饿死
        expect(taskObservations).toHaveLength(1);
        expect(taskObservations[0].hydrated).toBe(false);
        expect(taskObservations[0].unitCount).toBe(0);
        // 插队不影响水合收尾：全部行照常恢复
        expect(h.manager.unitCount()).toBe(3);
        expect(h.manager.snapshot('s3')).toEqual(
            expect.objectContaining({status: 'interrupted'}),
        );
    });

    it('T-H3: disposed 中止——首个让步点后 dispose，全部行不再 adopt、settled 查询不再发起', async () => {
        const fake = createFakeRunStateStore();
        for (let i = 1; i <= 3; i += 1) {
            fake.seed(makeRow(`s${i}`, 'p'));
        }
        fake.seed(makeRow('done', 'p', {status: 'settled'}));
        let yieldCount = 0;
        let h!: ReturnType<typeof createHarness>;
        h = createHarness({
            runStateStore: fake.store,
            yieldQuantum: async () => {
                yieldCount += 1;
                if (yieldCount === 1) {
                    h.manager.dispose(); // 首个让步点（任何行 adopt 前）dispose
                }
            },
        });
        await h.manager.hydrate();

        // 让步点后复查 disposed：循环中止——0 行 adopt（后续不发起新单元）、
        // 直接放行不卡死。R14 起两次 list 扫描（starting/running + settled）都在
        // 核心 hydrateRunStates 首查一次发出，dispose 中止的是端上 adopt/回填循环：
        // 此后不再有任何持久层读（list 总数停在首查的 2 次）。
        expect(h.manager.isHydrated()).toBe(true);
        expect(h.manager.unitCount()).toBe(0);
        expect(fake.calls.filter(call => call.op === 'list')).toHaveLength(2);
        expect(h.manager.getSettledProjection('done')).toBe(null);
    });

    it('T-H3 变体: 中途让步点后 dispose——已 adopt 行的单元随 dispose 销毁，剩余行不再 adopt', async () => {
        const fake = createFakeRunStateStore();
        for (let i = 1; i <= 3; i += 1) {
            fake.seed(makeRow(`s${i}`, 'p'));
        }
        let yieldCount = 0;
        let h!: ReturnType<typeof createHarness>;
        h = createHarness({
            runStateStore: fake.store,
            yieldQuantum: async () => {
                yieldCount += 1;
                if (yieldCount === 2) {
                    // 第二个让步点：s1 已 adopt、s2/s3 未——此刻 dispose（模拟慢扫描
                    // 撞上 runtime 重建）
                    h.manager.dispose();
                }
            },
        });
        await h.manager.hydrate();

        // dispose 销毁 s1 的单元后，s2/s3 不再进注册表（进表则 unitCount > 0）
        expect(h.manager.unitCount()).toBe(0);
        expect(h.manager.isHydrated()).toBe(true); // 中止后仍放行
        // 持久层读停在核心首查的两次扫描（R14：active 循环中止即 return，
        // 后续不再触碰持久层）
        expect(fake.calls.filter(call => call.op === 'list')).toHaveLength(2);
    });
});
