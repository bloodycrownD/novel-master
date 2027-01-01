/**
 * 收尾校准探针测试（Step 7 自 subagent-run-probe.test 改写，T-G2 等价）。
 *
 * 旧探针（use-run-resume-probe/useSubagentRunProbe）的「恢复方向」随单元
 * 水合退役；这里只保留「收尾方向」——模拟 RUN_FINISHED/RUN_FAILED 事件
 * 丢失（registry 已无注册），校准兜底应触发 onRunLost。分别覆盖：
 * - 纯逻辑：手动 calibrate / 轮询触发 / 复询防抖 / dispose 清理
 * - manager 级集成：事件丢失 → settle('failed') + refcount 归零；
 *   starting（受理空窗）不参与校准防误杀。
 */
import {describe, expect, it, jest, beforeEach, afterEach} from '@jest/globals';
import {AppState} from 'react-native';
import {EVENT_AGENT_RUN_STARTED} from '@novel-master/core/model/events';
import {ABORT_KEY} from '@novel-master/core/model/abort';
import {AbortScopeFactory, SimpleEventBus, TOKEN_ESTIMATE_START_RATES} from '@novel-master/core/common';
import {RUN_FINISH_CALIBRATION_INTERVAL_MS, RUN_FINISH_CALIBRATION_RECONFIRM_DELAY_MS, RunFinishCalibrationProbe} from '@/lib/logic/chat/run-finish-calibration-probe'
import {
    SessionStreamUnitManager,
} from '@/lib/service/chat/impl/session-stream-unit-manager.service';
import {CoreServices} from '@novel-master/core/registry';
import {Container} from '@/lib/container';
import {StreamTokenEstimator} from '@/lib/logic/chat/stream-token-estimator';
import {UserInput} from '@novel-master/core/model/agent';

// R14：受理门禁/在途判定的真源收核心——dist 直构真 SessionRunUnitManager + 真 agent
// abort registry（与生产装配同源，session-stream-unit-persist.test 同款 harness）。
// 本套件的「registry 已无注册」用真实例的自然态表达（用例全程不 register）。
const {SessionRunUnitManager} = require('../../../packages/core/dist/internal/domain/manager/session-run-state/session-run-unit.manager.js') as {SessionRunUnitManager: new (deps: Record<string, unknown>) => {canAcceptRun(sessionId: string): boolean; acceptRun(input: {sessionId: string; projectId: string}): void; markRunStarted(sessionId: string): void; recordRunState(state: unknown): void; writeThroughRunState(state: unknown): void; flushRunState(sessionId: string): void; settleRunState(input: unknown): void; forgetRunState(sessionId: string): void; hydrateRunStates(): Promise<unknown>; writeFinalRate(sessionId: string, payload: unknown): void}};
const {AbortRegistry: CoreAbortRegistry} = require('../../../packages/core/dist/internal/domain/component/abort/abort-registry.js') as {AbortRegistry: new () => unknown};
const {createAgentAbortRegistry} = require('../../../packages/core/dist/internal/domain/component/abort/agent-abort-registry.js') as {createAgentAbortRegistry: (deps: Record<string, unknown>) => {has(sessionId: string): boolean; abort(sessionId: string): void}};

function flushTimers(ms: number): Promise<void> {
    return new Promise<void>(resolve => {
        setTimeout(resolve, ms);
        jest.advanceTimersByTime(ms);
    });
}

describe('run-finish-calibration-probe — 纯逻辑', () => {
    beforeEach(() => {
        jest.useFakeTimers();
    });
    afterEach(() => {
        jest.useRealTimers();
    });

    it('calibrate：活跃会话未注册 → 复询后仍 false 触发 onRunLost', async () => {
        const onRunLost = jest.fn();
        const probe = RunFinishCalibrationProbe.create({
            activeSessionIds: () => ['s1'],
            isRunRegistered: () => false,
            onRunLost,
        });
        probe.calibrate();
        // 复询防抖延迟前不触发
        expect(onRunLost).not.toHaveBeenCalled();
        await flushTimers(RUN_FINISH_CALIBRATION_RECONFIRM_DELAY_MS + 50);
        expect(onRunLost).toHaveBeenCalledTimes(1);
        expect(onRunLost).toHaveBeenCalledWith('s1');
        probe.dispose();
    });

    it('第一次 false、复询时变 true 则不收尾（防抖避免误判）', async () => {
        const onRunLost = jest.fn();
        let registered = false;
        const probe = RunFinishCalibrationProbe.create({
            activeSessionIds: () => ['s1'],
            isRunRegistered: () => {
                const v = registered;
                registered = true;
                return v;
            },
            onRunLost,
        });
        probe.calibrate();
        await flushTimers(RUN_FINISH_CALIBRATION_RECONFIRM_DELAY_MS + 50);
        expect(onRunLost).not.toHaveBeenCalled();
        probe.dispose();
    });

    it('已注册的会话不排复询（主路径健康时校准零动作）', async () => {
        const onRunLost = jest.fn();
        const isRunRegistered = jest.fn(() => true);
        const probe = RunFinishCalibrationProbe.create({
            activeSessionIds: () => ['s1'],
            isRunRegistered,
            onRunLost,
        });
        probe.calibrate();
        await flushTimers(RUN_FINISH_CALIBRATION_RECONFIRM_DELAY_MS + 50);
        expect(onRunLost).not.toHaveBeenCalled();
        probe.dispose();
    });

    it('复询前会话已正常收尾（activeSessionIds 不再包含）则不触发', async () => {
        const onRunLost = jest.fn();
        let active = true;
        const probe = RunFinishCalibrationProbe.create({
            activeSessionIds: () => (active ? ['s1'] : []),
            isRunRegistered: () => false,
            onRunLost,
        });
        probe.calibrate();
        active = false; // 复询前事件路径已收尾
        await flushTimers(RUN_FINISH_CALIBRATION_RECONFIRM_DELAY_MS + 50);
        expect(onRunLost).not.toHaveBeenCalled();
        probe.dispose();
    });

    it('轮询路径：setPollingEnabled(true) 后按周期触发校准', async () => {
        const onRunLost = jest.fn();
        const probe = RunFinishCalibrationProbe.create({
            activeSessionIds: () => ['s1'],
            isRunRegistered: () => false,
            onRunLost,
        });
        probe.setPollingEnabled(true);
        // 轮询周期刻度：interval 触发校准、排入复询，但复询未到不收尾
        jest.advanceTimersByTime(RUN_FINISH_CALIBRATION_INTERVAL_MS);
        expect(onRunLost).not.toHaveBeenCalled();
        jest.advanceTimersByTime(RUN_FINISH_CALIBRATION_RECONFIRM_DELAY_MS + 50);
        expect(onRunLost).toHaveBeenCalledTimes(1);
        probe.dispose();
    });

    it('dispose 后复询不再触发 onRunLost（定时器随 dispose 清理）', async () => {
        const onRunLost = jest.fn();
        const probe = RunFinishCalibrationProbe.create({
            activeSessionIds: () => ['s1'],
            isRunRegistered: () => false,
            onRunLost,
        });
        probe.calibrate();
        // 排入 800ms 复询后、到期前销毁
        probe.dispose();
        await flushTimers(RUN_FINISH_CALIBRATION_RECONFIRM_DELAY_MS + 50);
        expect(onRunLost).not.toHaveBeenCalled();
    });

    it('轮询关闭（默认/setPollingEnabled(false)）时不触发周期校准', async () => {
        const onRunLost = jest.fn();
        const probe = RunFinishCalibrationProbe.create({
            activeSessionIds: () => ['s1'],
            isRunRegistered: () => false,
            onRunLost,
        });
        await flushTimers(RUN_FINISH_CALIBRATION_INTERVAL_MS * 3);
        expect(onRunLost).not.toHaveBeenCalled();
        probe.dispose();
    });
});

describe('run-finish-calibration-probe — manager 级集成', () => {
    /** AppState mock：取走 listener 供测试主动触发前台回焦。 */
    let appStateListener: (state: string) => void = () => undefined;
    let appStateSpy: ReturnType<typeof jest.spyOn>;
    const liveManagers: SessionStreamUnitManager[] = [];

    beforeEach(() => {
        jest.useFakeTimers();
        CoreServices.get('agentActivityService').decrement();
        appStateListener = () => undefined;
        appStateSpy = jest.spyOn(AppState, 'addEventListener');
        appStateSpy.mockImplementation(
            (_event: unknown, cb: (state: string) => void) => {
                appStateListener = cb;
                return {remove: () => undefined} as unknown as {remove: () => void};
            },
        );
    });
    afterEach(() => {
        for (const manager of liveManagers.splice(0)) {
            manager.dispose();
        }
        CoreServices.get('agentActivityService').decrement();
        appStateSpy.mockRestore();
        jest.useRealTimers();
    });

    function createManagerHarness() {
        const eventBus = new SimpleEventBus();
        // R14：在途判定（isRunRegistered）走真 agent abort registry——本套件的
        // 「registry 已无注册」= 真实例的自然态（全程不 register），不再用 has 桩。
        const sharedAbortRegistry = new CoreAbortRegistry();
        const agentAbortRegistry = createAgentAbortRegistry({registry: sharedAbortRegistry, key: ABORT_KEY.agent, fromController: (controller: AbortController) => AbortScopeFactory.fromController(controller)});
        // R14 后核心管理器零构造参数，持久层/门禁/速率读回改 CoreContainer 内部行现取：
        // 按行登记假件（sessionRunState 内存空 store；streamMetricsRepository 空转——
        // 缺行会让收尾写速率抛错、跳过 refcount decrement，正是本套件要抓的红）；
        // agentTurn 只露 isSessionRunActive（本套件的在途判定走本地 abort registry 适配器）。
        const registerInternalRow = (name: string, value: unknown): void => (CoreServices as unknown as {register(name: PropertyKey, value: unknown): void}).register(name, value);
        registerInternalRow('sessionRunStateService', {
            async upsert() {
                return {ok: true as const, value: undefined};
            },
            async listByStatuses() {
                return {ok: true as const, value: [] as never[]};
            },
        });
        registerInternalRow('streamMetricsRepository', {
            query: async () => ({ok: true as const, value: null}),
            save: async () => ({ok: true as const, value: undefined}),
            clear: async () => ({ok: true as const, value: undefined}),
        });
        registerInternalRow('agentTurnService', {isSessionRunActive: () => false});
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
            recordRunState: (state: unknown) => coreRunUnit.recordRunState(state as never),
            writeThroughRunState: (state: unknown) => coreRunUnit.writeThroughRunState(state as never),
            flushRunState: (sessionId: string) => coreRunUnit.flushRunState(sessionId),
            settleRunState: (input: unknown) => coreRunUnit.settleRunState(input as never),
            forgetRunState: (sessionId: string) => coreRunUnit.forgetRunState(sessionId),
            hydrateRunStates: () => coreRunUnit.hydrateRunStates(),
            writeSessionFinalRate: (sessionId: string, payload: unknown) => coreRunUnit.writeFinalRate(sessionId, payload),
        };
        const sessions = {
            // 错误通道迁移四期：sessions/projects 读口走 Result；读口名收敛 queryById / getById。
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
            () => new Promise<void>(() => undefined), // 挂起：终态只由校准兜底驱动
        );
        // 对象装配拍板②：manager 七依赖改类内取值属性经登记表现取——套件走真登记表，
        // 逐名 Container.register 盖同名（构造 params 无必填项）。
        Container.register('eventBus', eventBus);
        Container.register('runRepository', runRepository as never);
        Container.register('sessions', sessions as never);
        Container.register('projects', projects as never);
        Container.register('notifications', {registerTapHandling: jest.fn(() => jest.fn()), navigateToChatTab: jest.fn(), startKeepAliveService: jest.fn(async () => undefined), stopKeepAliveService: jest.fn(async () => undefined), notifyRunFinished: jest.fn(async () => undefined)} as never);
        // run 入口住 agentRunManager 行（同层依赖整改②）：manager 经 .run 触达，
        // 挂起实现保持「终态只由校准兜底驱动」的现场。
        Container.register('agentTurn', {run: runAgentTurn} as never);
        // 消息读口已收敛 queryByParams 单口（返回 Result 空集；旧 listBySession/Tail/Page 已退役）。
        Container.register('messages', {queryByParams: jest.fn(async () => ({ok: true as const, value: [] as unknown[]}))} as never);
        Container.register('streamUnitTuning', {yieldQuantum: async () => undefined} as never);
        Container.register('tokenEstimatorFactory', {createForSession: () => StreamTokenEstimator.create(TOKEN_ESTIMATE_START_RATES)});
        const manager = new SessionStreamUnitManager();
        manager.markHydrated();
        liveManagers.push(manager);
        return {eventBus, manager};
    }

    it('事件丢失（registry 已无注册）→ 轮询校准 settle(failed) 且 refcount 归零', async () => {
        // runAgentTurn 挂起 + FINISHED 永不到达 = 终态事件丢失现场。
        const h = createManagerHarness();
        h.manager.startRun('a', 'p', new UserInput('hi'));
        h.eventBus.publish(EVENT_AGENT_RUN_STARTED, {
            sessionId: 'a',
            projectId: 'p',
            runId: 'r1',
        });
        expect(h.manager.snapshot('a')?.status).toBe('running');
        expect(CoreServices.get('agentActivityService').isActive()).toBe(true);

        // 推进轮询周期 + 复询防抖：校准收尾生效
        await flushTimers(RUN_FINISH_CALIBRATION_INTERVAL_MS + 1);
        await flushTimers(RUN_FINISH_CALIBRATION_RECONFIRM_DELAY_MS + 50);

        expect(h.manager.snapshot('a')?.status).toBe('failed');
        expect(CoreServices.get('agentActivityService').isActive()).toBe(false);
    });

    it('前台回焦触发校准（AppState → active 走 calibrate 路径）', async () => {
        const h = createManagerHarness();
        h.manager.startRun('a', 'p', new UserInput('hi'));
        h.eventBus.publish(EVENT_AGENT_RUN_STARTED, {
            sessionId: 'a',
            projectId: 'p',
            runId: 'r1',
        });

        // 不推进轮询周期，仅模拟回前台
        appStateListener('active');
        await flushTimers(RUN_FINISH_CALIBRATION_RECONFIRM_DELAY_MS + 50);
        expect(h.manager.snapshot('a')?.status).toBe('failed');
        expect(CoreServices.get('agentActivityService').isActive()).toBe(false);
    });

    it('starting 单元（RUN_STARTED 未达、runId 未回填）不参与校准——受理空窗防误杀', async () => {
        const h = createManagerHarness();
        h.manager.startRun('a', 'p', new UserInput('hi'));
        expect(h.manager.snapshot('a')?.status).toBe('starting');

        appStateListener('active');
        await flushTimers(RUN_FINISH_CALIBRATION_RECONFIRM_DELAY_MS + 50);
        // starting 不被校准收尾（死 starting 由 startRun 的 finally 兜底）
        expect(h.manager.snapshot('a')?.status).toBe('starting');
    });
});
