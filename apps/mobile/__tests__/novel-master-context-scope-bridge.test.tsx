/**
 * T-M4（Step 9）：scopeBridge.setCurrentSession 的接线——目标在当前项目在用列表内
 * 直接写指针；不在（通知点按了已删/已调和掉的会话）走 refreshScope 调和、不直接写指针。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import type {MobileNovelMasterRuntime} from '@/runtime/types';

jest.mock('@/services/session-stream-unit-manager.service', () => {
    const instances: unknown[] = [];
    class MockSessionStreamUnitManager {
        setUiBridge = jest.fn();
        setPrefBridge = jest.fn();
        setScopeBridge = jest.fn((bridge: unknown): void => {
            instances.push(bridge);
        });
        dispose = jest.fn();
    }
    return {SessionStreamUnitManager: MockSessionStreamUnitManager, __instances: instances};
});

jest.mock('@/lib/manager/startup-cleanup.manager', () => ({
    StartupCleanupManager: {run: jest.fn(async () => undefined)},
}));
jest.mock('@novel-master/core/session-run-state', () => ({
    createSessionRunStateService: jest.fn(() => ({})),
}));
jest.mock('@/services/stream-token-estimator', () => ({
    StreamTokenEstimator: {primeModelHint: jest.fn(), createForSession: jest.fn()},
}));
jest.mock('@/lib/toast/app-toast', () => ({
    AppToast: {show: jest.fn()},
}));
jest.mock('@/services/mcp-oauth.service', () => ({
    McpOauthService: {listen: jest.fn(() => () => undefined)},
}));
jest.mock('@/storage/app-ui-prefs', () => ({
    AppUiPrefs: {
        create: jest.fn(() => ({
            get: jest.fn(async () => ({ok: true as const, value: undefined})),
            set: jest.fn(async () => undefined),
            delete: jest.fn(async () => ({ok: true as const, value: undefined})),
            listKeys: jest.fn(async () => []),
        })),
    },
}));
jest.mock('@/storage/app-ui-pref-io', () => ({
    AppUiPrefIo: {readBoolPref: jest.fn(async () => false)},
}));
jest.mock('../src/storage/app-version-guard', () => ({
    AppVersionGuard: {syncAppVersionForRichRender: jest.fn(async () => ({ok: true as const, value: 1}))},
}));
jest.mock('../src/runtime/create-mobile-runtime', () => ({
    MobileRuntimeFactory: {create: jest.fn(async () => ({ok: true as const, value: mockRuntime}))},
}));

const {NovelMasterProvider, useNovelMaster} = require('@/runtime/novel-master-context');
const managerModule = require('@/services/session-stream-unit-manager.service');

/** 会话行：ChatSession 形状 + copyStatus（core 落地前测试先行）。 */
type SessionRow = {
    id: string;
    projectId: string;
    title: string | null;
    parentSessionId: string | null;
    createdAtMs: number;
    updatedAtMs: number;
    copyStatus?: 'copying' | 'failed' | null;
};

const sessionRows: SessionRow[] = [
    {id: 's-alive', projectId: 'p1', title: 'A', parentSessionId: null, createdAtMs: 1, updatedAtMs: 100, copyStatus: null},
    {id: 's-new', projectId: 'p1', title: 'B', parentSessionId: null, createdAtMs: 1, updatedAtMs: 300, copyStatus: null},
];

let persistedSessionId: string | null = null;
const state = {
    getCurrentProjectId: jest.fn(async () => ({ok: true as const, value: 'p1'})),
    getCurrentSessionId: jest.fn(async () => ({ok: true as const, value: persistedSessionId})),
    setCurrentProjectId: jest.fn(async () => undefined),
    setCurrentSessionId: jest.fn(async (id: string) => {
        persistedSessionId = id;
    }),
    resetCurrentProjectId: jest.fn(async () => undefined),
    resetCurrentSessionId: jest.fn(async () => {
        persistedSessionId = null;
    }),
};

/** 只造 scope / 桥接线触碰的口；其余 runtime 成员本测试不读。 */
const mockRuntime = {
    conn: {},
    kkv: {},
    state,
    projects: {
        list: jest.fn(async () => [{id: 'p1', name: 'P1', createdAtMs: 1, updatedAtMs: 1}]),
    },
    sessions: {
        listByProject: jest.fn(async (projectId: string) => ({
            ok: true as const,
            value: sessionRows.filter(row => row.projectId === projectId),
        })),
    },
    mcp: {connectionManager: {closeAll: jest.fn(async () => undefined)}},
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

async function renderReadyProvider(): Promise<{bridge: {setCurrentSession: (sessionId: string) => Promise<void>}}> {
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
    return {bridge: bridges[bridges.length - 1]};
}

beforeEach(() => {
    jest.clearAllMocks();
    persistedSessionId = null;
    managerModule.__instances.length = 0;
    mockRuntime.sessions.listByProject = jest.fn(async (projectId: string) => ({
        ok: true as const,
        value: sessionRows.filter(row => row.projectId === projectId),
    }));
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
        mockRuntime.sessions.listByProject = jest.fn(async () => ({ok: false as const, error: new Error('db closed')}));
        // bootstrap 的 MobileScope.load 已写一次指针（落回退会话）；桥这次调用不得再写。
        const writesBefore = state.setCurrentSessionId.mock.calls.length;

        await act(async () => {
            await bridge.setCurrentSession('s-alive');
        });

        expect(state.setCurrentSessionId.mock.calls.length).toBe(writesBefore);
        expect(probeCtx?.scope.sessionId).toBe('s-new');
    });
});
