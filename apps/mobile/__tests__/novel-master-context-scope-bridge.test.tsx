/**
 * T-M4（Step 9）：scopeBridge.setCurrentSession 的接线——目标在当前项目在用列表内
 * 直接写指针；不在（通知点按了已删/已调和掉的会话）走 refreshScope 调和、不直接写指针。
 * 另含 T-K8/T-K9：消息通知偏好桥与常驻保活启动挂点（都挂在 ready 后的桥装配 effect 里）。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach, afterEach} from '@jest/globals';
import {AppError, Result, SimpleEventBus} from '@novel-master/core/common';
import notifee from '@notifee/react-native';
import {Platform} from 'react-native';
import {AgentFinishedNotification} from '@/lib/manager/agent-finished-notification.manager';
import type {SessionStreamPrefBridge} from '@/lib/service/chat/port/session-stream-unit-manager.port';
import TestRenderer, {act} from 'react-test-renderer';
import type {MobileNovelMasterRuntime} from '@/lib/manager/runtime.port';

jest.mock('@/lib/service/chat/impl/session-stream-unit-manager.service', () => {
    const instances: unknown[] = [];
    const prefBridges: SessionStreamPrefBridge[] = [];
    class MockSessionStreamUnitManager {
        setUiBridge = jest.fn();
        setPrefBridge = jest.fn((bridge: SessionStreamPrefBridge): void => {
            prefBridges.push(bridge);
        });
        setScopeBridge = jest.fn((bridge: unknown): void => {
            instances.push(bridge);
        });
        dispose = jest.fn();
    }
    return {SessionStreamUnitManager: MockSessionStreamUnitManager, __instances: instances, __prefBridges: prefBridges};
});

jest.mock('@/lib/manager/startup-cleanup.manager', () => ({
    // 行体 = new 本类（对象装配拍板①）：替身按类给，实例 run 即 jest.fn。
    StartupCleanupManager: class {
        run = jest.fn(async () => undefined);
    },
}));
jest.mock('@/lib/logic/chat/stream-token-estimator', () => ({
    StreamTokenEstimator: {primeModelHint: jest.fn(), createForSession: jest.fn()},
}));
jest.mock('@/lib/app-toast', () => ({
    AppToast: {show: jest.fn()},
}));
jest.mock('@/api/mcp/mcp.service', () => ({
    // registry 行 `new McpService()`，替身按类给；listenOAuthCallback 行为不读
    // （deep link 平台段），返回退订函数即可。
    McpService: class {
        listenOAuthCallback = jest.fn(() => () => undefined);
    },
}));
jest.mock('@/lib/repository/ui-pref/impl/ui-pref.repository', () => ({
    // uiPrefRepository 行体 = new UiPrefRepository()（对象装配拍板①：kkv 经类内取值属性取核心行，
    // 原 UiPrefRepository.create(kkv) 工厂随「不许工厂函数造对象」退役）。替身按类给：
    // 实例成员直转 store 级替身——app-entry 的 syncAppVersionForRichRender 与通知偏好桥的
    // readBoolPref 都在 store 级单参形态；store 替身提为模块级，T-K8/T-K9 的
    // mockResolvedValue 改打在 store 实例上。
    UiPrefRepository: class {
        get = mockUiPrefStore.get;
        set = mockUiPrefStore.set;
        listKeys = mockUiPrefStore.listKeys;
        readBoolPref = mockUiPrefStore.readBoolPref;
        syncAppVersionForRichRender = mockUiPrefStore.syncAppVersionForRichRender;
    },
}));
/** uiPrefRepository 行返回的 store 替身（factory 引用 mock 前缀变量，jest hoist 允许）。 */
const mockUiPrefStore = {
    get: jest.fn(async () => ({ok: true as const, value: undefined})),
    set: jest.fn(async () => undefined),
    listKeys: jest.fn(async () => []),
    readBoolPref: jest.fn(async (_key: string, fallback: boolean) => fallback),
    syncAppVersionForRichRender: jest.fn(async () => ({ok: true as const, value: 1})),
};
// 真装配在本模块 create() 内做 CoreServices.install(...)（di 方案：核心行表条目装配点，
// 手机端 agentTurn / fileHistory 等行已改道核心行表）；替身按测试代装最小条目——缺条目
// 即「未登记」红。skspEnv / agentTurnExtras 手机代不装、yieldFn / sessionFsOptions 留空，
// 与生产手机代同形；requestFnFor 不做事，误取即抛（与核心行表测试同口径）。
jest.mock('../src/bootstrap/create-mobile-runtime', () => ({
    MobileRuntimeFactory: {create: jest.fn(async () => {
        const coreRegistry = jest.requireActual('@novel-master/core/registry') as typeof import('@novel-master/core/registry');
        const coreCommon = jest.requireActual('@novel-master/core/common') as typeof import('@novel-master/core/common');
        const {CoreServices} = coreRegistry;
        const {SimpleEventBus} = coreCommon;
        const skspDb = {map: new Map<string, string>(), get: async (ref: string) => skspDb.map.get(ref) ?? null, set: async (ref: string, plain: string) => {skspDb.map.set(ref, plain);}, delete: async (ref: string) => skspDb.map.delete(ref), has: async (ref: string) => skspDb.map.has(ref)};
        CoreServices.install({conn: mockRuntime.conn, eventBus: new SimpleEventBus(), requestFnFor: (timeoutMs: number): never => {throw new Error(`requestFnFor is not wired in this test (timeoutMs=${timeoutMs})`);}, skspDb});
        // 补登 sessionRunState 行（真装配要 DB 依赖）：app-entry 装配链经
        // CoreServices.get('sessionRunStateService') 取件（原 createSessionRunStateService({conn})），
        // register 只进条目不动行缓存，取件时拿到这里的替身。
        CoreServices.register('sessionRunStateService', {
            upsert: async () => coreCommon.Result.ok(undefined),
            settle: async () => coreCommon.Result.ok(undefined),
            listByStatuses: async () => coreCommon.Result.ok([]),
        });
        // app-entry 重建清场经核心行 mcpService.closeAll：本测试不读其行为，给最小 stub。
        CoreServices.register('mcpService', {prime: async () => undefined, closeAll: async () => undefined} as never);
        return {ok: true as const, value: mockRuntime};
    })},
}));

const {NovelMasterProvider, useNovelMaster} = require('@/components/app/novel-master-context');
const managerModule = require('@/lib/service/chat/impl/session-stream-unit-manager.service');

/** 会话行：完整 Session 形状。 */
type SessionRow = {
    id: string;
    projectId: string;
    title: string | null;
    parentSessionId: string | null;
    createdAtMs: number;
    updatedAtMs: number;
    deletedAtMs: null;
    agentConfig: null;
    copyStatus: 'copying' | 'failed' | null;
    copySourceSessionId: string | null;
    copySourceSeq: number | null;
};

const sessionRows: SessionRow[] = [
    {id: 's-alive', projectId: 'p1', title: 'A', parentSessionId: null, createdAtMs: 1, updatedAtMs: 100, deletedAtMs: null, agentConfig: null, copyStatus: null, copySourceSessionId: null, copySourceSeq: null},
    {id: 's-new', projectId: 'p1', title: 'B', parentSessionId: null, createdAtMs: 1, updatedAtMs: 300, deletedAtMs: null, agentConfig: null, copyStatus: null, copySourceSessionId: null, copySourceSeq: null},
];

let persistedSessionId: string | null = null;
const state = {
    getCurrentProjectId: jest.fn(async () => ({ok: true as const, value: 'p1'})),
    getCurrentSessionId: jest.fn(async () => ({ok: true as const, value: persistedSessionId})),
    setCurrentProjectId: jest.fn(async () => ({ok: true as const, value: undefined})),
    setCurrentSessionId: jest.fn(async (id: string) => {
        persistedSessionId = id;
        return {ok: true as const, value: undefined};
    }),
    resetCurrentProjectId: jest.fn(async () => ({ok: true as const, value: undefined})),
    resetCurrentSessionId: jest.fn(async () => {
        persistedSessionId = null;
        return {ok: true as const, value: undefined};
    }),
};

/** 只造 scope / 桥接线触碰的口；其余 runtime 成员本测试不读。 */
const mockRuntime = {
    conn: {},
    kkv: {},
    // 条目 eventBus（MobileEntryRows）：登记表 install 后登记行/管理器的类内取值属性
    // 经 Container.get('eventBus') 现取（对象装配拍板②）——缺条目即「未登记」红。
    eventBus: new SimpleEventBus(),
    state,
    // chatMessages 行（桥注入 effect 经 Container.get('chatMessages').streamUnits()）构造期
    // pick 的 runtime 条目（R14/R21 后行 deps 清单）：compactionRepository→compactionRun
    // ——本测试不读其行为，全给最小 stub。
    messages: {},
    compactionRun: {},
    // chatConfig 行（桥注入的 isNotificationEnabled）pick preferences / compactionConditionsRepository
    // （→ compactionConditions 条目）：行为不读，最小 stub。
    preferences: {},
    compactionConditions: {},
    projects: {
        list: jest.fn(async () => Result.ok([{id: 'p1', name: 'P1', createdAtMs: 1, updatedAtMs: 1}])),
    },
    // ScopeService.load 与 SessionsApi.listByProject 都走 sessions.queryByParams（旧
    // listByProject 端口方法已退役）：按 projectId（+ 可选 parentSessionId）过滤会话行。
    sessions: {
        queryByParams: jest.fn(async (params: {projectId: string; parentSessionId?: string | null}) => Result.ok(
            sessionRows.filter(row => row.projectId === params.projectId && (params.parentSessionId === undefined || row.parentSessionId === params.parentSessionId)),
        )),
    },
    // vfs 统一路径重构后 ServiceFactory 构造期解引用 runtime.vfs / runtime.vfsIo()（skills 服务装配），
    // 缺成员会在 bootstrap 里抛 TypeError → status 永远到不了 ready；本测试不读其行为，给最小 stub。
    vfs: () => ({}),
    vfsIo: () => ({}),
    // token 预热改走 Container.get('chatPromptTokens').primeModelHint（界面壳 W3，不再直引
    // StreamTokenEstimator）：primeModelHint 经取值属性懒读 sessions / agentService / models
    // 三个条目——条目缺位会在预热 effect 读 deps 那一刻抛「未登记」，这里给最小 stub
    // （转发到 stream-token-estimator mock，行为不读）。agentService 是 runtime 成员
    // （runtime.port），mobile 登记表与核心行表不合并、无回退，故必须由 runtime 条目提供。
    agentService: {},
    models: {},
} as unknown as MobileNovelMasterRuntime;

type Ctx = {status: string; scope: {sessionId: string | undefined}};
let probeCtx: Ctx | undefined;

function Probe(): null {
    probeCtx = useNovelMaster() as unknown as Ctx;
    return null;
}

/** 等条件成立；超时抛错而不是让断言读到半截状态。 */
async function waitFor(predicate: () => boolean): Promise<void> {
    for (let i = 0; i < 200 && !predicate(); i++) {
        await act(async () => {
            await new Promise(resolve => setTimeout(resolve, 0));
        });
    }
    if (!predicate()) {
        throw new Error('waitFor 超时');
    }
}

async function renderReadyProvider(): Promise<{bridge: {setCurrentSession: (sessionId: string) => Promise<void>}; prefBridge: SessionStreamPrefBridge}> {
    probeCtx = undefined;
    await act(async () => {
        TestRenderer.create(
            <NovelMasterProvider>
                <Probe />
            </NovelMasterProvider>,
        );
    });
    await waitFor(() => probeCtx?.status === 'ready');
    const bridges = managerModule.__instances as {setCurrentSession: (sessionId: string) => Promise<void>}[];
    return {bridge: bridges[bridges.length - 1], prefBridge: managerModule.__prefBridges[managerModule.__prefBridges.length - 1]};
}

beforeEach(() => {
    jest.clearAllMocks();
    persistedSessionId = null;
    managerModule.__instances.length = 0;
    managerModule.__prefBridges.length = 0;
    // Manager 改类后复位口是实例方法（类本身不存状态，方法只是模块 holder 的行为入口），现造实例调用。
    new AgentFinishedNotification().resetKeepAliveStateForTests();
    mockRuntime.sessions.queryByParams = jest.fn(async (params: {projectId: string; parentSessionId?: string | null}) => Result.ok(
        sessionRows.filter(row => row.projectId === params.projectId && (params.parentSessionId === undefined || row.parentSessionId === params.parentSessionId)),
    ));
});

describe('scopeBridge.setCurrentSession 接线（T-M4）', () => {
    it('目标在在用列表内：直接写指针并更新 scope', async () => {
        const {bridge} = await renderReadyProvider();

        await act(async () => {
            await bridge.setCurrentSession('s-alive');
        });

        expect(state.setCurrentSessionId).toHaveBeenCalledWith('s-alive');
        expect(probeCtx?.scope.sessionId).toBe('s-alive');
    });

    it('目标不在在用列表内：走 refreshScope 调和，不直接写目标指针', async () => {
        const {bridge} = await renderReadyProvider();
        // 先落一个有效当前会话，再点按一个已不存在的会话 id。
        await act(async () => {
            await bridge.setCurrentSession('s-alive');
        });
        const loadReads = state.getCurrentSessionId.mock.calls.length;

        await act(async () => {
            await bridge.setCurrentSession('ghost');
        });

        expect(state.setCurrentSessionId).not.toHaveBeenCalledWith('ghost');
        // refreshScope 重新跑了 MobileScope.load（指针读数多一次）。
        expect(state.getCurrentSessionId.mock.calls.length).toBe(loadReads + 1);
        // 指针仍指向原有效会话（调和保持），scope 同步。
        expect(state.setCurrentSessionId).toHaveBeenLastCalledWith('s-alive');
        expect(probeCtx?.scope.sessionId).toBe('s-alive');
    });

    it('在用列表读失败：不写指针，走 refreshScope 后静默保持', async () => {
        const {bridge} = await renderReadyProvider();
        // 桥经 chatSessionsApi.listByProject → sessions.queryByParams 读在用列表：让这口返错。
        mockRuntime.sessions.queryByParams = jest.fn(async () => Result.err(new AppError('INFRA_UNEXPECTED_ERROR')));
        // bootstrap 的 MobileScope.load 已写一次指针（落回退会话）；桥这次调用不得再写。
        const writesBefore = state.setCurrentSessionId.mock.calls.length;

        await act(async () => {
            await bridge.setCurrentSession('s-alive');
        });

        expect(state.setCurrentSessionId.mock.calls.length).toBe(writesBefore);
        expect(probeCtx?.scope.sessionId).toBe('s-new');
    });
});

describe('通知偏好桥与常驻保活启动挂点（T-K8/T-K9）', () => {
    const {UiPrefRepository} = require('@/lib/repository/ui-pref/impl/ui-pref.repository');
    const originalOS = Platform.OS;

    afterEach(() => {
        new AgentFinishedNotification().resetKeepAliveStateForTests();
        (Platform as {OS: string}).OS = originalOS;
    });

    it('T-K9 prefBridge 按消息通知存储真值读：默认关，开则 true', async () => {
        const {prefBridge} = await renderReadyProvider();
        await expect(prefBridge.isNotificationEnabled()).resolves.toBe(false);
        mockUiPrefStore.readBoolPref.mockResolvedValue(true);
        await expect(prefBridge.isNotificationEnabled()).resolves.toBe(true);
    });

    it('T-K8 开关开：桥装配后拉起常驻空闲通知', async () => {
        // 常驻链路带 Android 平台门禁，须显式切到 Android。
        (Platform as {OS: string}).OS = 'android';
        mockUiPrefStore.readBoolPref.mockResolvedValue(true);
        await renderReadyProvider();
        const displayNotification = notifee.displayNotification as unknown as jest.Mock;
        await waitFor(() => displayNotification.mock.calls.length > 0);
        expect(displayNotification).toHaveBeenCalledWith(
            expect.objectContaining({
                id: 'nm-agent-keepalive',
                android: expect.objectContaining({asForegroundService: true, ongoing: true}),
            }),
        );
    });

    it('T-K8 开关关：零拉起', async () => {
        (Platform as {OS: string}).OS = 'android';
        mockUiPrefStore.readBoolPref.mockResolvedValue(false);
        await renderReadyProvider();
        await act(async () => {
            await new Promise(resolve => setTimeout(resolve, 0));
        });
        expect(notifee.displayNotification).not.toHaveBeenCalled();
    });
});
