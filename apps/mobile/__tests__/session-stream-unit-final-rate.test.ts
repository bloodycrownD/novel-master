/**
 * 冻结末值速率（「上次生成 … · N tok/s」）测试。
 *
 * 覆盖：
 * - 活跃期实时速率可读（delta 累积下 > 0），暂停期随时刻自然衰减；
 * - 同 tick 多 delta：实时速率不爆表（core 采样器同刻去重的 mobile 侧交叉验收）；
 * - 收尾冻结：settle 取末值（窗口以最后样本时刻收尾）、随 settled 投影
 *   常驻，单元宽限销毁后仍可读且**不随时刻衰减**；
 * - stream_metrics 落库：settle 经 streamMetricsRepository 写 `finalRate`（值可解析）；
 * - 跨重启：新 manager + 同 KKV 数据水合 settled 行后，投影带回速率；
 * - 水合 runId 一致性校验（B-1 加固）：旧格式值（无 runId）照常采用速率，
 *   runId 与 settled 行不一致的残留快照当缺值（不显示 tok/s）；
 * - 极简 runtime（无 streamMetricsRepository）：退化为内存冻结值，不抛错。
 *
 * @module test/session-stream-unit-final-rate
 */
import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import {EVENT_AGENT_RUN_FINISHED, EVENT_AGENT_RUN_STARTED, EVENT_AGENT_STREAM_TEXT_DELTA} from '@novel-master/core/model/events';
import {Result, SimpleEventBus, TOKEN_ESTIMATE_START_RATES, type AppError} from '@novel-master/core/common';
import {StreamFinalRate} from '@novel-master/core/model/chat';
import type {SessionRunState, SessionRunStatus} from '@novel-master/core/model/session-run-state';
import type {SessionRunStateSettleInput} from '@novel-master/core/service/session-run-state';
// R14 run 生命周期通道的真身（readPath：hydrateRunStates 的 KKV 读回 / runId 判定 /
// writeFinalRate 的序列化都在这层 core 管理器内）：测试经 core internal 直引桥出
// AgentTurnService 的 run 态成员（与 core tdbc-conformance 套件「从 internal 直引」
// 同一口径），KKV 矩阵不桩化复刻。
import {SessionRunUnitManager} from '../../../packages/core/dist/internal/domain/manager/session-run-state/session-run-unit.manager.js';
import {CoreServices} from '@novel-master/core/registry';
import {Container} from '@/lib/container';
import {StreamTokenEstimator} from '@/lib/logic/chat/stream-token-estimator';
import {AgentStreamMetrics} from '@/lib/hooks/chat/useAgentStreamMetrics'
import {SessionStreamUnitManager} from '@/lib/service/chat/impl/session-stream-unit-manager.service';
import {UserInput} from '@novel-master/core/model/agent';

const TEST_SETTLED_GRACE_MS = 5_000;

/** 与 manager 构造参数同形的 run 状态服务窄口（实现类型模块私有）。 */
interface TestRunStateStore {
    upsert(state: SessionRunState): Promise<Result<void, AppError>>;
    settle(input: SessionRunStateSettleInput): Promise<Result<void, AppError>>;
    listByStatuses(
        statuses: readonly SessionRunStatus[],
    ): Promise<Result<SessionRunState[], AppError>>;
}

/** 内存版 run 状态服务（真实 upsert/settle/listByStatuses 语义）。 */
function createFakeRunStateStore() {
    const rows = new Map<string, SessionRunState>();
    const store: TestRunStateStore = {
        async upsert(state) {
            rows.set(state.sessionId, {...state});
            return Result.ok(undefined);
        },
        async settle(input) {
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
                partialText: null,
                partialThinking: null,
                pendingChildrenJson: null,
                updatedAtMs: input.updatedAtMs,
            });
            return Result.ok(undefined);
        },
        async listByStatuses(statuses) {
            const rowsByStatus = [...rows.values()]
                .filter(row => (statuses as readonly string[]).includes(row.status))
                .map(row => ({...row}));
            return Result.ok(rowsByStatus);
        },
    };
    return store;
}

/** 内存版速率仓储（session kkv stream_metrics 域收进核心 StreamMetricsRepository 后的替身：按会话单键存序列化快照）。 */
function createFakeStreamMetricsRepository() {
    const values = new Map<string, string>();
    return {
        values,
        read: (sessionId: string) => values.get(sessionId),
        service: {
            async query(sessionId: string) {
                return Result.ok(values.get(sessionId) ?? null);
            },
            async save(sessionId: string, value: string) {
                values.set(sessionId, value);
                return Result.ok(undefined);
            },
            async clear(sessionId: string) {
                values.delete(sessionId);
                return Result.ok(undefined);
            },
        },
    };
}

/** 缺省替身（无持久层）：读写全空、恒成功——writeFinalRate 的尾写不抛错即可。 */
function noopStreamMetricsRepository() {
    return {
        async query() {
            return Result.ok(null);
        },
        async save() {
            return Result.ok(undefined);
        },
        async clear() {
            return Result.ok(undefined);
        },
    };
}

function buildHarness(options?: {
    runStateStore?: TestRunStateStore;
    streamMetrics?: ReturnType<typeof createFakeStreamMetricsRepository>['service'];
}) {
    const eventBus = new SimpleEventBus();
    const runAgentTurn = jest.fn(
        async (_runtime: unknown, _scope: unknown, _content: string) => undefined,
    );
    // runRepository：core SessionRunUnitManager 真桥（AgentTurnService 成员名适配）。
    // KKV 序列化、水合读回、runId 一致性判定全走 core 真实现。
    // store / streamMetricsRepository / agentTurn 三依赖已上收核心内部行（构造参数随对象装配
    // 退役）：逐行登记替身（条目优先于行，register 只盖同名）；速率仓储缺省给空转替身
    //（读写恒空恒成功 = 无持久层，writeFinalRate 尾写 no-op 不抛错）。
    const runUnit = new SessionRunUnitManager();
    CoreServices.register('sessionRunStateService', (options?.runStateStore ?? {
        async upsert() {
            return Result.ok(undefined);
        },
        async listByStatuses() {
            return Result.ok([]);
        },
    }) as never);
    (CoreServices as unknown as {register(name: string, value: unknown): void}).register('streamMetricsRepository', options?.streamMetrics ?? noopStreamMetricsRepository());
    CoreServices.register('agentTurnService', {isSessionRunActive: () => false} as never);
    const runRepository = {
        canAcceptRun: (sessionId: string) => runUnit.canAcceptRun(sessionId),
        isSessionRunActive: (sessionId: string) => runUnit.isRunStateActive(sessionId),
        markRunStarted: (sessionId: string) => runUnit.markRunStarted(sessionId),
        recordRunState: (state: SessionRunState) => runUnit.recordRunState(state),
        writeThroughRunState: (state: SessionRunState) => runUnit.writeThroughRunState(state),
        flushRunState: (sessionId: string) => runUnit.flushRunState(sessionId),
        forgetRunState: (sessionId: string) => runUnit.forgetRunState(sessionId),
        acceptRun: (input: {sessionId: string; projectId: string}) => runUnit.acceptRun(input),
        settleRunState: (input: SessionRunStateSettleInput) => runUnit.settleRunState(input),
        cancelRun: (_sessionId: string) => false,
        hydrateRunStates: () => runUnit.hydrateRunStates(),
        writeSessionFinalRate: (sessionId: string, payload: {readonly rate: number; readonly tokens: number; readonly atMs: number; readonly runId?: string} | null) => runUnit.writeFinalRate(sessionId, payload),
    };
    // 七个服务依赖已改登记表现取（对象装配拍板②）：逐槽给替身（条目优先于行），
    // 构造期即读 eventBus（订阅），其余调用时现取。
    Container.register('eventBus', eventBus as never);
    Container.register('runRepository', runRepository as never);
    // 错误通道迁移后 sessions/projects 读口走 Result：queryById / getById（旧 get 已收敛）。
    Container.register('sessions', {queryById: async (sessionId: string) => ({ok: true as const, value: {id: sessionId, title: '会话'}})} as never);
    Container.register('projects', {getById: async (projectId: string) => ({ok: true as const, value: {id: projectId, name: '项目'}})} as never);
    // 消息管线回源已统一走 queryByParams（旧 listBySessionTail/Page 两读口随核心消息口收敛退役）。
    Container.register('messages', {
        queryByParams: jest.fn(async () => ({ok: true as const, value: [] as unknown[]})),
    } as never);
    Container.register('agentTurn', {run: runAgentTurn} as never);
    Container.register('notifications', {registerTapHandling: jest.fn(() => jest.fn()), navigateToChatTab: jest.fn(), startKeepAliveService: jest.fn(async () => undefined), stopKeepAliveService: jest.fn(async () => undefined), notifyRunFinished: jest.fn(async () => undefined)} as never);
    Container.register('streamUnitTuning', {settledGraceMs: TEST_SETTLED_GRACE_MS, yieldQuantum: async () => undefined} as never);
    Container.register('tokenEstimatorFactory', {createForSession: () => StreamTokenEstimator.create(TOKEN_ESTIMATE_START_RATES)});
    const manager = new SessionStreamUnitManager();
    // 无持久层：水合手动标记完成（settled 投影读口受 hydrated 门禁约束）；
    // 有持久层：交给构造 kick 的 hydrate（跨重启用例显式 await）。
    if (options?.runStateStore == null) {
        manager.markHydrated();
    }
    return {eventBus, manager};
}

/** 跑一轮带流量的 run（每 250ms 一个 50 字符 delta）。 */
function driveRun(
    eventBus: SimpleEventBus,
    manager: SessionStreamUnitManager,
    deltaCount = 8,
): void {
    manager.startRun('s1', 'p1', new UserInput('hi'));
    eventBus.publish(EVENT_AGENT_RUN_STARTED, {
        sessionId: 's1',
        projectId: 'p1',
        runId: 'r1',
    });
    for (let i = 0; i < deltaCount; i += 1) {
        eventBus.publish(EVENT_AGENT_STREAM_TEXT_DELTA, {
            sessionId: 's1',
            runId: 'r1',
            text: 'x'.repeat(50),
        });
        jest.advanceTimersByTime(250);
    }
}

function finishRun(eventBus: SimpleEventBus): void {
    eventBus.publish(EVENT_AGENT_RUN_FINISHED, {
        sessionId: 's1',
        projectId: 'p1',
        runId: 'r1',
        stopReason: 'end_turn',
    } as never);
}

/**
 * 直接铺一行 settled（水合回填用的持久层行）：只测「按 sessionId 读 KKV +
 * 行身份比对」这一段，不跑真实收尾链路。
 */
async function seedSettledRow(
    store: TestRunStateStore,
    options?: {
        readonly runId?: string;
        readonly completionTokens?: number;
    },
): Promise<void> {
    await store.settle({
        sessionId: 's1',
        projectId: 'p1',
        runId: options?.runId ?? 'r1',
        startedAtMs: 1_000,
        textChars: 300,
        thinkingChars: 0,
        completionTokens: options?.completionTokens ?? 90,
        tokenSource: 'heuristic',
        updatedAtMs: 5_000,
    });
}

/** settled 投影 → 指标条文案（与水合结果同一口径）。 */
function buildLineFrom(
    manager: SessionStreamUnitManager,
    sessionId: string,
): string {
    const projection = manager.getSettledProjection(sessionId)!;
    return AgentStreamMetrics.buildChatLine({
        running: false,
        elapsedMs: projection.elapsedMs,
        completionTokens: projection.metrics.completionTokens,
        tokenSource: projection.metrics.tokenSource,
        tokensPerSecond: projection.rateTokensPerSecond,
    });
}

describe('冻结末值速率（stream-metrics-tokens-final-rate）', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        CoreServices.get('agentActivityService').decrement();
    });

    afterEach(() => {
        jest.useRealTimers();
        CoreServices.get('agentActivityService').decrement();
    });

    it('活跃期实时速率可读，暂停期随时刻衰减', () => {
        const h = buildHarness();
        driveRun(h.eventBus, h.manager);

        const live = h.manager.rateTokensPerSecond('s1', Date.now());
        expect(live).not.toBeNull();
        expect(live! > 0).toBe(true);

        // 不再有 delta、只推进时刻：分子不变分母增大 → 衰减。
        jest.advanceTimersByTime(3_000);
        const decayed = h.manager.rateTokensPerSecond('s1', Date.now());
        expect(decayed).not.toBeNull();
        expect(decayed! < live!).toBe(true);

        h.manager.dispose();
    });

    it('同 tick 多 delta 不产生爆表率：实时速率 0/null，第二时刻样本到达后恢复（B-1 交叉验收）', () => {
        const h = buildHarness();
        h.manager.startRun('s1', 'p1', new UserInput('hi'));
        h.eventBus.publish(EVENT_AGENT_RUN_STARTED, {
            sessionId: 's1',
            projectId: 'p1',
            runId: 'r1',
        });

        // 同一毫秒内 6 条 delta（共 300 字符）：事件同 tick 到达的形态（核心 B-1
        // 修复点是采样器同刻去重——本用例从 mobile 侧交叉验收）。
        const t0 = Date.now();
        for (let i = 0; i < 6; i += 1) {
            h.eventBus.publish(EVENT_AGENT_STREAM_TEXT_DELTA, {
                sessionId: 's1',
                runId: 'r1',
                text: 'x'.repeat(50),
            });
        }
        const batchTokens = h.manager.snapshot('s1')!.metrics.completionTokens;
        expect(batchTokens).toBe(68.16); // 300 个 latin × 0.2272（起点权重）
        // 旧实现（同刻不去重）的爆表形态 = 整批增量 ÷ 几毫秒：本批 68.16 tok ÷ 5ms 即
        // 万级 tok/s（旧实现此处实际读数 15000 tok/s——窗口首样本是批内首条 15 tok）。
        // 本用例的判据就是这种形态不能出现。
        const burstForm = (batchTokens * 1_000) / 5;
        expect(burstForm).toBeGreaterThan(1_000);

        // 指标条实时读口（ChatStreamMetricsBarLive 读 manager.rateTokensPerSecond）：
        // 同刻只剩 1 条样本 → 窗口样本不足 → 0/null，而不是整批÷几毫秒。
        const atSameTick = h.manager.rateTokensPerSecond('s1', t0);
        const justAfter = h.manager.rateTokensPerSecond('s1', t0 + 5);
        expect(atSameTick === null || atSameTick === 0).toBe(true);
        expect(justAfter === null || justAfter === 0).toBe(true);

        // 第二时刻样本到达后恢复：窗口首样本 = 同刻最终累计值，速率按真实增量算。
        jest.advanceTimersByTime(250);
        h.eventBus.publish(EVENT_AGENT_STREAM_TEXT_DELTA, {
            sessionId: 's1',
            runId: 'r1',
            text: 'x'.repeat(50),
        });
        const nextTokens = h.manager.snapshot('s1')!.metrics.completionTokens;
        const recovered = h.manager.rateTokensPerSecond('s1', Date.now());
        expect(recovered).not.toBeNull();
        expect(recovered! > 0).toBe(true);
        expect(recovered!).toBeCloseTo(
            ((nextTokens - batchTokens) * 1_000) / 250,
            6,
        );
        // 与爆表形态数量级拉开（真值 60 tok/s vs 爆表形态万级）。
        expect(recovered!).toBeLessThan(burstForm / 10);

        h.manager.dispose();
    });

    it('收尾冻结末值：随 settled 投影常驻，单元销毁后不随时间衰减', () => {
        const h = buildHarness();
        driveRun(h.eventBus, h.manager);
        // 收尾前再停 3s：冻结值应取「最后一段在有输出时」的速度，不被停顿拉低。
        jest.advanceTimersByTime(3_000);
        const liveBeforeSettle = h.manager.rateTokensPerSecond('s1', Date.now());

        finishRun(h.eventBus);
        const projection = h.manager.getSettledProjection('s1');
        expect(projection).not.toBeNull();
        const frozen = projection!.rateTokensPerSecond;
        expect(frozen).not.toBeNull();
        expect(frozen! > 0).toBe(true);
        // 冻结值 = 末值快照，不低于（被停顿拖低的）实时读数。
        expect(frozen! >= liveBeforeSettle!).toBe(true);

        // 宽限销毁：单元出表，读数走 settled 投影——冻结值不随时刻变化。
        jest.advanceTimersByTime(TEST_SETTLED_GRACE_MS + 1_000);
        expect(h.manager.snapshot('s1')).toBe(null);
        expect(h.manager.rateTokensPerSecond('s1', Date.now())).toBe(frozen);
        expect(h.manager.rateTokensPerSecond('s1', Date.now() + 600_000)).toBe(
            frozen,
        );

        h.manager.dispose();
    });

    it('settle 把末值速率写入 session KKV（stream_metrics/finalRate，值可解析）', async () => {
        const kkv = createFakeStreamMetricsRepository();
        // R14 后 KKV 读写都收口核心 run 单元管理器（经 runRepository），写入门控是
        // 「有持久层」——本用例同时给 store 与 kkv，与生产有持久层装配同形。
        const h = buildHarness({runStateStore: createFakeRunStateStore(), streamMetrics: kkv.service});
        // 有持久层时投影读口受水合门禁约束：先等首次水合完成再跑本轮 run。
        await h.manager.hydrate();
        driveRun(h.eventBus, h.manager);
        finishRun(h.eventBus);

        const raw = kkv.read('s1');
        const parsed = StreamFinalRate.parseSnapshot(raw ?? null);
        const projection = h.manager.getSettledProjection('s1');
        expect(parsed).not.toBeNull();
        expect(parsed!.rate).toBe(projection!.rateTokensPerSecond);
        // 自检字段：采样当时的累计 token 与时刻都带上了。
        expect(parsed!.tokens).toBe(projection!.metrics.completionTokens);
        expect(parsed!.atMs > 0).toBe(true);

        h.manager.dispose();
    });

    it('跨重启水合：新 manager 从 session KKV 读回冻结速率到 settled 投影', async () => {
        const kkv = createFakeStreamMetricsRepository();
        const store = createFakeRunStateStore();
        const first = buildHarness({runStateStore: store, streamMetrics: kkv.service});
        // 有持久层时投影读口受水合门禁约束：先等首次水合完成再跑本轮 run。
        await first.manager.hydrate();
        driveRun(first.eventBus, first.manager);
        finishRun(first.eventBus);
        const frozen = first.manager.getSettledProjection('s1')!.rateTokensPerSecond;
        first.manager.dispose();
        expect(frozen).not.toBeNull();

        // 「重启」：新 manager 实例 + 同 run_state 行 + 同 session KKV 数据。
        const second = buildHarness({runStateStore: store, streamMetrics: kkv.service});
        await second.manager.hydrate();
        const projection = second.manager.getSettledProjection('s1');
        expect(projection).not.toBeNull();
        expect(projection!.rateTokensPerSecond).toBe(frozen);
        expect(second.manager.rateTokensPerSecond('s1', Date.now())).toBe(frozen);

        second.manager.dispose();
    });

    it('极简 runtime（无速率持久层）：冻结值仍走内存投影，不抛错', () => {
        const h = buildHarness();
        driveRun(h.eventBus, h.manager);
        finishRun(h.eventBus);
        jest.advanceTimersByTime(TEST_SETTLED_GRACE_MS + 1_000);

        const projection = h.manager.getSettledProjection('s1');
        expect(projection).not.toBeNull();
        expect(projection!.rateTokensPerSecond).not.toBeNull();

        h.manager.dispose();
    });

    it('子会话（消费型 run）：也产出 settled 投影与冻结速率，且不写持久层/KKV', async () => {
        const kkv = createFakeStreamMetricsRepository();
        const store = createFakeRunStateStore();
        const settleCalls: string[] = [];
        const spyStore: TestRunStateStore = {
            ...store,
            async settle(input) {
                settleCalls.push(input.sessionId);
                return store.settle(input);
            },
        };
        const h = buildHarness({runStateStore: spyStore, streamMetrics: kkv.service});
        // 有持久层时投影读口受水合门禁约束：先等首次水合完成。
        await h.manager.hydrate();
        // 子会话 run：不经 manager.startRun 发起，事件到达时 lazy 建消费型单元。
        const childId = 'child-1';
        h.eventBus.publish(EVENT_AGENT_RUN_STARTED, {
            sessionId: childId,
            projectId: 'p1',
            runId: 'rc',
        });
        for (let i = 0; i < 6; i += 1) {
            h.eventBus.publish(EVENT_AGENT_STREAM_TEXT_DELTA, {
                sessionId: childId,
                runId: 'rc',
                text: 'x'.repeat(50),
            });
            jest.advanceTimersByTime(250);
        }
        h.eventBus.publish(EVENT_AGENT_RUN_FINISHED, {
            sessionId: childId,
            projectId: 'p1',
            runId: 'rc',
            stopReason: 'end_turn',
        } as never);

        // 收尾即产出投影（含冻结速率）；此后推进时间不衰减，且速率读口可用——
        // 单元被 LRU 淘汰后由投影兜底（子会话屏「上次生成」不断源）。
        const atSettle = h.manager.getSettledProjection(childId);
        expect(atSettle).not.toBeNull();
        expect(atSettle!.metrics.completionTokens).toBe(68.16); // 300 个 latin × 0.2272（起点权重）
        const frozenRate = atSettle!.rateTokensPerSecond;
        expect(frozenRate).not.toBeNull();
        jest.advanceTimersByTime(TEST_SETTLED_GRACE_MS + 1_000);
        expect(h.manager.getSettledProjection(childId)!.rateTokensPerSecond).toBe(
            frozenRate,
        );
        expect(h.manager.rateTokensPerSecond(childId, Date.now())).toBe(frozenRate);

        // 消费型 run 不写持久层、不落 KKV（无跨重启读回路径，避免留无人读的行）。
        expect(settleCalls).not.toContain(childId);
        expect(kkv.read(childId)).toBeUndefined();

        h.manager.dispose();
    });

    it('零输出 run 收尾删掉上一轮 KKV 速率：水合不再拼出凭空造数的 tok/s（B-1）', async () => {
        const kkv = createFakeStreamMetricsRepository();
        const store = createFakeRunStateStore();
        const first = buildHarness({runStateStore: store, streamMetrics: kkv.service});
        await first.manager.hydrate();
        // 第一轮：有流量的 run 把末值速率落进 KKV。
        driveRun(first.eventBus, first.manager);
        finishRun(first.eventBus);
        expect(kkv.read('s1')).not.toBeUndefined();
        expect(
            first.manager.getSettledProjection('s1')!.rateTokensPerSecond,
        ).not.toBeNull();

        // 第二轮：同会话零输出 run（无 delta → 采样器无样本），事件路径收尾。
        first.manager.startRun('s1', 'p1', new UserInput('再来一次'));
        first.eventBus.publish(EVENT_AGENT_RUN_STARTED, {
            sessionId: 's1',
            projectId: 'p1',
            runId: 'r2',
        });
        first.eventBus.publish(EVENT_AGENT_RUN_FINISHED, {
            sessionId: 's1',
            projectId: 'p1',
            runId: 'r2',
            stopReason: 'end_turn',
        } as never);

        // 本轮无速率：KKV 键必须已删（留着就是上一轮的陈旧值）。
        expect(kkv.read('s1')).toBeUndefined();
        expect(first.manager.getSettledProjection('s1')!.rateTokensPerSecond).toBe(
            null,
        );
        first.manager.dispose();

        // 「重启」：新 manager + 同一份 run_state 行与 KKV 数据水合。
        const restarted = buildHarness({
            runStateStore: store,
            streamMetrics: kkv.service,
        });
        await restarted.manager.hydrate();
        const hydrated = restarted.manager.getSettledProjection('s1');
        expect(hydrated).not.toBeNull();
        expect(hydrated!.rateTokensPerSecond).toBeNull();
        // 文案省略速率段（缺值即省略，不把上一轮的速度拼到本轮「上次生成」上）。
        expect(hydrated!.metrics.completionTokens).toBe(0);
        expect(
            AgentStreamMetrics.buildChatLine({
                running: false,
                elapsedMs: hydrated!.elapsedMs,
                completionTokens: hydrated!.metrics.completionTokens,
                tokenSource: hydrated!.metrics.tokenSource,
                tokensPerSecond: hydrated!.rateTokensPerSecond,
            }),
        ).not.toContain('tok/s');
        restarted.manager.dispose();
    });

    it('旧格式快照（无 runId）水合仍正常显示速率：缺字段不判坏数据（B-1 加固的向后兼容）', async () => {
        const kkv = createFakeStreamMetricsRepository();
        const store = createFakeRunStateStore();
        // settled 行是本轮 run（r2）的，KKV 里是加固前写下的旧格式值：只有
        // rate/tokens/atMs 三个字段，没有任何 run 身份。
        await seedSettledRow(store, {runId: 'r2', completionTokens: 90});
        const legacyRaw = '{"rate":42.5,"tokens":90,"atMs":4000}';
        await kkv.service.save('s1', legacyRaw);

        // 编解码侧：缺 runId 的旧值照常解析成功（不因缺字段判坏数据）。
        const parsedLegacy = StreamFinalRate.parseSnapshot(legacyRaw);
        expect(parsedLegacy).not.toBeNull();
        expect(parsedLegacy!.rate).toBe(42.5);
        expect(parsedLegacy!.runId).toBeUndefined();

        // 水合侧：无 runId 可比对 → 走兼容路径，速率照常带进 settled 投影与文案。
        const h = buildHarness({runStateStore: store, streamMetrics: kkv.service});
        await h.manager.hydrate();
        const projection = h.manager.getSettledProjection('s1');
        expect(projection).not.toBeNull();
        expect(projection!.rateTokensPerSecond).toBe(42.5);
        expect(h.manager.rateTokensPerSecond('s1', Date.now())).toBe(42.5);
        expect(buildLineFrom(h.manager, 's1')).toContain('tok/s');

        h.manager.dispose();
    });

    it('水合 runId 不一致（上一轮快照残留）：当缺值，不显示速率（B-1 加固）', async () => {
        const kkv = createFakeStreamMetricsRepository();
        const store = createFakeRunStateStore();
        // 第一轮 run r1 走真实收尾链路：row 与 KKV 都是 r1，快照带上 runId。
        const first = buildHarness({runStateStore: store, streamMetrics: kkv.service});
        await first.manager.hydrate();
        driveRun(first.eventBus, first.manager);
        finishRun(first.eventBus);
        const rawAfterFirst = kkv.read('s1');
        expect(StreamFinalRate.parseSnapshot(rawAfterFirst ?? null)!.runId).toBe('r1');
        expect(
            first.manager.getSettledProjection('s1')!.rateTokensPerSecond,
        ).not.toBeNull();
        first.manager.dispose();

        // 第二轮 run r2 只把 settled 行换成本轮身份——模拟「settle 行已落库、
        // 上一轮的 KKV 值还在（收尾后即被杀进程 / 本轮 KKV 写尚未覆盖）：
        // 没有校验的话，重启会把 r1 的速度拼到 r2 的「上次生成」上。
        await seedSettledRow(store, {runId: 'r2', completionTokens: 0});

        const restarted = buildHarness({runStateStore: store, streamMetrics: kkv.service});
        await restarted.manager.hydrate();
        const projection = restarted.manager.getSettledProjection('s1');
        expect(projection).not.toBeNull();
        expect(projection!.rateTokensPerSecond).toBeNull();
        // 速率读口同样为 null（不回落上一轮冻结值），文案省略速率段。
        expect(restarted.manager.rateTokensPerSecond('s1', Date.now())).toBeNull();
        expect(buildLineFrom(restarted.manager, 's1')).not.toContain('tok/s');

        restarted.manager.dispose();
    });

    it('消费型单元宽限到期出表：snapshot 归 null、投影仍在、refcount 不变（C-1）', () => {
        const h = buildHarness();
        const childId = 'child-1';
        h.eventBus.publish(EVENT_AGENT_RUN_STARTED, {
            sessionId: childId,
            projectId: 'p1',
            runId: 'rc',
        });
        for (let i = 0; i < 6; i += 1) {
            h.eventBus.publish(EVENT_AGENT_STREAM_TEXT_DELTA, {
                sessionId: childId,
                runId: 'rc',
                text: 'x'.repeat(50),
            });
            jest.advanceTimersByTime(250);
        }
        h.eventBus.publish(EVENT_AGENT_RUN_FINISHED, {
            sessionId: childId,
            projectId: 'p1',
            runId: 'rc',
            stopReason: 'end_turn',
        } as never);

        // 宽限窗口内：单元仍在表（终态投影平滑落点）。
        expect(h.manager.snapshot(childId)).not.toBeNull();
        expect(CoreServices.get('agentActivityService').isActive()).toBe(false); // 消费型 run 不占 refcount

        // 宽限到期：单元按 onGraceExpired 出表（此前无回调会永久残留）。
        jest.advanceTimersByTime(TEST_SETTLED_GRACE_MS + 1);
        expect(h.manager.snapshot(childId)).toBe(null);
        // settled 投影仍在（子会话「上次生成」不断源）；refcount 不受摘除影响。
        const projection = h.manager.getSettledProjection(childId);
        expect(projection).not.toBeNull();
        expect(h.manager.rateTokensPerSecond(childId, Date.now())).toBe(
            projection!.rateTokensPerSecond,
        );
        expect(CoreServices.get('agentActivityService').isActive()).toBe(false);

        h.manager.dispose();
    });
});
