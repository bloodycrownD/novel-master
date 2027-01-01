/**
 * T-AM1-4/5：manager 里两张按 sessionId 键的常驻表必须挂 500 LRU。
 *
 * 病灶：`settledProjections` 与 `idleMessageViews` 都是无上界的 `new Map`。
 * 前者存每次 run 收尾的常驻投影，后者存**无单元会话的消息全文深拷贝**——
 * 用户长期使用即单调增长，`SESSION_STREAM_MAX_SETTLED_UNITS = 8` 那个 LRU
 * 只管 `units`，管不到它们。
 *
 * 观测面是「size 探针 + 具体 id 的读口」，不是「map 里没有这个 key」这种
 * 可被实现换形态绕开的弱观测。
 *
 * 独立文件（独立 jest 进程）：`runStartupMaintenanceOnce` 一类进程级标记
 * 不能被同文件首条用例消费掉。
 */
import {describe, expect, it, jest, afterEach} from '@jest/globals';
import {SimpleEventBus, TOKEN_ESTIMATE_START_RATES} from '@novel-master/core/common';
import {Container} from '@/lib/container';
import {SessionStreamUnitManager} from '@/lib/service/chat/impl/session-stream-unit-manager.service';
import {StreamTokenEstimator} from '@/lib/logic/chat/stream-token-estimator';
import {SessionViewCache} from '@/lib/logic/chat/chat-session-view-cache';

/** 与 manager 两张常驻表的 500 LRU 上限同值。 */
const CAP = 500;

const liveManagers: SessionStreamUnitManager[] = [];

afterEach(() => {
    while (liveManagers.length > 0) {
        liveManagers.pop()?.dispose();
    }
    SessionViewCache.clearAll();
});

/** 造一条 settled run_state 行（hydrate 的回填源）。 */
function settledRow(sessionId: string) {
    return {
        sessionId,
        projectId: 'p1',
        runId: `run-${sessionId}`,
        startedAtMs: 1,
        updatedAtMs: 2,
        textChars: 10,
        thinkingChars: 0,
        completionTokens: 20,
        tokenSource: 'provider',
        partialText: '',
        partialThinking: '',
    };
}

/**
 * 新建 manager。
 * - `runRepository.hydrateRunStates()`（R14 水合归核心的回填源）返回灌好的 settled 行，
 *   走 hydrate 的回填分支写 settledProjections；
 * - `yieldQuantum` 注同步 mock：hydrate 是**逐行 await** 的，
 *   用真实量子会让 CAP+1 次让步把用例拖到超时。
 *
 * 对象装配改道（原字面量 runtime 直构）：七个服务依赖改「假件逐名登记 + 数据参数
 * 留构造参数」——构造期只读 eventBus / notifications 两行，hydrate 经 runRepository 行。
 */
function createManager(opts: {
    readonly settledSessions: readonly string[];
    readonly skipHydrate?: boolean;
}): SessionStreamUnitManager {
    Container.register('eventBus', new SimpleEventBus() as never);
    // runRepository 假件：hydrateRunStates 一次回灌 settled 行（settled 速率段缺省 = 省略，不造数）；
    // isSessionRunActive 供收尾校准探针轮询（本套件无在途 run）。
    Container.register('runRepository', {
        hydrateRunStates: jest.fn(async () => ({ok: true as const, value: {interruptedRows: [], settledRows: opts.settledSessions.map(sid => ({row: settledRow(sid), finalRateTokensPerSecond: null}))}})),
        isSessionRunActive: jest.fn(() => false),
    } as never);
    Container.register('sessions', {get: jest.fn(async (id: string) => ({id, title: id}))} as never);
    Container.register('projects', {get: jest.fn(async (id: string) => ({id, name: id}))} as never);
    Container.register('messages', {} as never);
    Container.register('agentRunManager', {run: jest.fn(async () => undefined)} as never);
    Container.register('notifications', {registerTapHandling: jest.fn(() => jest.fn()), navigateToChatTab: jest.fn(), startKeepAliveService: jest.fn(async () => undefined), stopKeepAliveService: jest.fn(async () => undefined), notifyRunFinished: jest.fn(async () => undefined)} as never);
    // 持久化段生产恒启用（构造参数整改：原 runStateService 开关哨兵随纯内存死分支删除，
    // 触达一律经 runRepository 假件）。
    Container.register('streamUnitTuning', {yieldQuantum: async () => undefined} as never);
    Container.register('tokenEstimatorFactory', {createForSession: () => StreamTokenEstimator.create(TOKEN_ESTIMATE_START_RATES)});
    const manager = new SessionStreamUnitManager();
    liveManagers.push(manager);
    if (opts.skipHydrate !== true) {
        manager.markHydrated();
    }
    return manager;
}

/** 灌 idleMessageViews：公开入口 hydrateSessionMessages（无单元即写入）。 */
function fillIdleViews(
    manager: SessionStreamUnitManager,
    count: number,
    start = 0,
): void {
    for (let i = start; i < start + count; i++) {
        manager.hydrateSessionMessages(`idle-${i}`, 'p1');
    }
}

describe('AM-1 两张常驻表挂 500 LRU', () => {
    it('T-AM1-4 idleMessageViews 插入 CAP+1 → size 封顶且最旧淘汰', () => {
        const manager = createManager({settledSessions: [], skipHydrate: true});
        manager.markHydrated();
        fillIdleViews(manager, CAP + 1);
        expect(manager.idleMessageViewsSize()).toBe(CAP);
        // 最早写入的那个已被淘汰（读口回 null）
        expect(manager.readMessagesSnapshot('idle-0')).toBeNull();
        // 最近的还在
        expect(manager.readMessagesSnapshot(`idle-${CAP}`)).not.toBeNull();
    });

    it('T-AM1-4 settledProjections 插入 CAP+1 → size 封顶且最旧淘汰', async () => {
        const sessions = Array.from({length: CAP + 1}, (_, i) => `s-${i}`);
        const manager = createManager({settledSessions: sessions});
        await manager.hydrate();
        expect(manager.settledProjectionsSize()).toBe(CAP);
        // 最早写入的投影已被淘汰（读口回 null）
        expect(manager.getSettledProjection('s-0')).toBeNull();
        // 最近的还在
        expect(manager.getSettledProjection(`s-${CAP}`)).not.toBeNull();
    });

    it('T-AM1-5 LRU 命中刷新新鲜度 → 最近读过的会话不被淘汰', () => {
        const manager = createManager({settledSessions: [], skipHydrate: true});
        manager.markHydrated();
        fillIdleViews(manager, CAP);
        // 刷新最旧那条的新鲜度（命中即 delete+set 重排）
        expect(manager.readMessagesSnapshot('idle-0')).not.toBeNull();
        // 再灌一条新的 ⇒ 淘汰的应该是现在的最旧（idle-1），而不是刚读过的 idle-0
        fillIdleViews(manager, 1, CAP);
        expect(manager.idleMessageViewsSize()).toBe(CAP);
        expect(manager.readMessagesSnapshot('idle-0')).not.toBeNull();
        expect(manager.readMessagesSnapshot('idle-1')).toBeNull();
    });
});
