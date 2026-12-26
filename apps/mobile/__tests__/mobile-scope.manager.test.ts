/**
 * T-M3（Step 9）：MobileScope.load / setMobileProject 的回退落点——指针失效时落到
 * `updatedAtMs` 最大的在用会话、指针有效时不重摆。
 * T-M4（Step 9）：resolveTapTarget 的目标校验。
 */
import {beforeEach, describe, expect, it, jest} from '@jest/globals';
import {Container} from '@/lib/container';

/** 会话行：Session 形状（断言面不读的字段按在用态补零）。 */
type SessionRow = {
    id: string;
    projectId: string;
    title: string | null;
    parentSessionId: string | null;
    createdAtMs: number;
    updatedAtMs: number;
};

function session(id: string, updatedAtMs: number): SessionRow {
    return {id, projectId: 'p1', title: id, parentSessionId: null, createdAtMs: 1, updatedAtMs};
}

let sessionRows: SessionRow[] = [];

/** 只造 scope 触碰的三个口（scope 服务工厂的 deps：state / projects / sessions，登记行懒解析）。 */
const state = {
    getCurrentProjectId: jest.fn(async () => ({ok: true as const, value: 'p1'})),
    getCurrentSessionId: jest.fn(async () => ({ok: true as const, value: null as string | null})),
    setCurrentProjectId: jest.fn(async () => ({ok: true as const, value: undefined})),
    setCurrentSessionId: jest.fn(async () => ({ok: true as const, value: undefined})),
    resetCurrentProjectId: jest.fn(async () => ({ok: true as const, value: undefined})),
    resetCurrentSessionId: jest.fn(async () => ({ok: true as const, value: undefined})),
};

const projects = {
    list: jest.fn(async () => ({ok: true as const, value: [{id: 'p1', name: 'P1', createdAtMs: 1, updatedAtMs: 1}]})),
};

const sessions = {
    queryByParams: jest.fn(async () => ({ok: true as const, value: sessionRows})),
};

/** scope 行真化后经登记表装配（对象装配改道：类零参构造，state/projects/sessions 三个条目假件登记后取 scope 行）。 */
Container.register('state', state as never);
Container.register('projects', projects as never);
Container.register('sessions', sessions as never);
const scope = Container.get('scope');

beforeEach(() => {
    jest.clearAllMocks();
    sessionRows = [];
});

describe('MobileScope.load 回退落点（T-M3）', () => {
    it('指针失效时落到 updatedAtMs 最大的在用会话，而不是列表第一个', async () => {
        sessionRows = [session('s-old', 100), session('s-new', 300), session('s-mid', 200)];
        state.getCurrentSessionId.mockImplementation(async () => ({ok: true as const, value: 'gone'}));

        const loaded = await scope.load();

        expect(loaded.ok).toBe(true);
        expect((loaded as {value: {sessionId: string | undefined}}).value.sessionId).toBe('s-new');
        expect(state.resetCurrentSessionId).toHaveBeenCalledTimes(1);
        expect(state.setCurrentSessionId).toHaveBeenCalledWith('s-new');
    });

    it('指针仍有效时不重摆指针', async () => {
        sessionRows = [session('s1', 100), session('s2', 200)];
        state.getCurrentSessionId.mockImplementation(async () => ({ok: true as const, value: 's1'}));

        const loaded = await scope.load();

        expect((loaded as {value: {sessionId: string | undefined}}).value.sessionId).toBe('s1');
        expect(state.resetCurrentSessionId).not.toHaveBeenCalled();
        expect(state.setCurrentSessionId).not.toHaveBeenCalled();
    });
});

describe('MobileScope.setMobileProject 回退落点（T-M3）', () => {
    it('切项目后落到 updatedAtMs 最大的在用会话', async () => {
        sessionRows = [session('s-old', 100), session('s-new', 300)];

        const next = await scope.setMobileProject('p1');

        expect(state.setCurrentProjectId).toHaveBeenCalledWith('p1');
        expect((next as {value: {sessionId: string | undefined}}).value.sessionId).toBe('s-new');
        expect(state.setCurrentSessionId).toHaveBeenCalledWith('s-new');
    });
});

describe('MobileScope.resolveTapTarget（T-M4）', () => {
    it('目标在在用列表内返回目标，不在返回 null', () => {
        expect(scope.resolveTapTarget('s1', new Set(['s1', 's2']))).toBe('s1');
        expect(scope.resolveTapTarget('ghost', new Set(['s1', 's2']))).toBeNull();
    });
});
