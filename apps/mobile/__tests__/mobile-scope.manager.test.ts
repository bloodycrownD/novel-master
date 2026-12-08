/**
 * T-M3（Step 9）：MobileScope.load / setMobileProject 的回退落点——指针失效时落到
 * `updatedAtMs` 最大的在用会话、复制占位（`copyStatus` 非空）不作候选、空候选保持 undefined。
 * T-M4（Step 9）：resolveTapTarget 的目标校验。
 */
import {beforeEach, describe, expect, it, jest} from '@jest/globals';
import type {MobileNovelMasterRuntime} from '@/lib/manager/runtime.port';

const {MobileScope} = require('@/lib/service/scope/impl/scope.service');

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

function session(id: string, updatedAtMs: number, copyStatus: SessionRow['copyStatus'] = null): SessionRow {
    return {id, projectId: 'p1', title: id, parentSessionId: null, createdAtMs: 1, updatedAtMs, copyStatus};
}

let sessionRows: SessionRow[] = [];

/** 只造 scope 触碰的三个口；其余 runtime 成员 scope 不读。 */
const state = {
    getCurrentProjectId: jest.fn(async () => ({ok: true as const, value: 'p1'})),
    getCurrentSessionId: jest.fn(async () => ({ok: true as const, value: null as string | null})),
    setCurrentProjectId: jest.fn(async () => undefined),
    setCurrentSessionId: jest.fn(async () => undefined),
    resetCurrentProjectId: jest.fn(async () => undefined),
    resetCurrentSessionId: jest.fn(async () => undefined),
};

const mockRuntime = {
    state,
    projects: {
        list: jest.fn(async () => [{id: 'p1', name: 'P1', createdAtMs: 1, updatedAtMs: 1}]),
    },
    sessions: {
        listByProject: jest.fn(async () => ({ok: true as const, value: sessionRows})),
    },
} as unknown as MobileNovelMasterRuntime;

beforeEach(() => {
    jest.clearAllMocks();
    sessionRows = [];
});

describe('MobileScope.load 回退落点（T-M3）', () => {
    it('指针失效时落到 updatedAtMs 最大的在用会话，而不是列表第一个', async () => {
        sessionRows = [session('s-old', 100), session('s-new', 300), session('s-mid', 200)];
        state.getCurrentSessionId.mockImplementation(async () => ({ok: true as const, value: 'gone'}));

        const loaded = await MobileScope.load(mockRuntime);

        expect(loaded.ok).toBe(true);
        expect((loaded as {value: {sessionId: string | undefined}}).value.sessionId).toBe('s-new');
        expect(state.resetCurrentSessionId).toHaveBeenCalledTimes(1);
        expect(state.setCurrentSessionId).toHaveBeenCalledWith('s-new');
    });

    it('候选里 updatedAtMs 最大的复制占位被跳过，落到普通会话', async () => {
        sessionRows = [session('s-copying', 400, 'copying'), session('s-failed', 350, 'failed'), session('s-live', 300)];
        state.getCurrentSessionId.mockImplementation(async () => ({ok: true as const, value: 'gone'}));

        const loaded = await MobileScope.load(mockRuntime);

        expect((loaded as {value: {sessionId: string | undefined}}).value.sessionId).toBe('s-live');
        expect(state.setCurrentSessionId).toHaveBeenCalledWith('s-live');
    });

    it('全部是复制占位时保持 undefined，不写指针', async () => {
        sessionRows = [session('s-copying', 400, 'copying'), session('s-failed', 350, 'failed')];
        state.getCurrentSessionId.mockImplementation(async () => ({ok: true as const, value: 'gone'}));

        const loaded = await MobileScope.load(mockRuntime);

        expect((loaded as {value: {sessionId: string | undefined}}).value.sessionId).toBeUndefined();
        expect(state.setCurrentSessionId).not.toHaveBeenCalled();
    });

    it('指针仍有效时不重摆指针', async () => {
        sessionRows = [session('s1', 100), session('s2', 200)];
        state.getCurrentSessionId.mockImplementation(async () => ({ok: true as const, value: 's1'}));

        const loaded = await MobileScope.load(mockRuntime);

        expect((loaded as {value: {sessionId: string | undefined}}).value.sessionId).toBe('s1');
        expect(state.resetCurrentSessionId).not.toHaveBeenCalled();
        expect(state.setCurrentSessionId).not.toHaveBeenCalled();
    });
});

describe('MobileScope.setMobileProject 回退落点（T-M3）', () => {
    it('切项目后落到 updatedAtMs 最大的在用会话', async () => {
        sessionRows = [session('s-old', 100), session('s-new', 300)];

        const next = await MobileScope.setMobileProject(mockRuntime, 'p1');

        expect(state.setCurrentProjectId).toHaveBeenCalledWith('p1');
        expect((next as {value: {sessionId: string | undefined}}).value.sessionId).toBe('s-new');
        expect(state.setCurrentSessionId).toHaveBeenCalledWith('s-new');
    });

    it('候选全为复制占位时重置会话指针，返回 undefined', async () => {
        sessionRows = [session('s-copying', 400, 'copying')];

        const next = await MobileScope.setMobileProject(mockRuntime, 'p1');

        expect((next as {value: {sessionId: string | undefined}}).value.sessionId).toBeUndefined();
        expect(state.setCurrentSessionId).not.toHaveBeenCalled();
        expect(state.resetCurrentSessionId).toHaveBeenCalledTimes(1);
    });
});

describe('MobileScope.resolveTapTarget（T-M4）', () => {
    it('目标在在用列表内返回目标，不在返回 null', () => {
        expect(MobileScope.resolveTapTarget('s1', new Set(['s1', 's2']))).toBe('s1');
        expect(MobileScope.resolveTapTarget('ghost', new Set(['s1', 's2']))).toBeNull();
    });
});
