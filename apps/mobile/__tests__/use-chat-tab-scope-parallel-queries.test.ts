/**
 * init-busy-yield Step 3 / T-C1：ChatTab 首屏查询并行化后的行为守护。
 *
 * - reloadLists：projects.get 与会话列表拉取（经 useSessionList → sessions
 *   service → core listByProject）只依赖 pid、互不依赖，应并行发起（发起
 *   时间交叠）；projects.list 仍先行（pid 兜底）。
 * - refreshChatMeta：getCurrentModelId 与 loadChatAgentMeta 互不依赖，
 *   应并行发起；赋值顺序与失败语义保持。
 * - 首屏三触发（scope dep effect / Provider conversation effect /
 *   useFocusEffect）经 refreshChatMeta 内 inflight 复用合并：在途时同参
 *   重入共享一轮查询，落定后新调用新起一轮，参数变化不复用旧 inflight。
 *
 * 只 mock meta/token 服务槽与每轮 runtime 的受控桩（经登记表 fake-services 槽注入，
 * spec §10.4）；被测 hook 用真实实现。
 * 受控 deferred：挂起中「另一路已发起」即并行证明（串行版必须等前路完成）。
 */
import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {useChatTabScope} from '@/lib/hooks/chat/useChatTabScope';
import {ChatAgentMeta} from '../src/lib/logic/chat/chat-agent-meta'

// useSessionList 的聚焦重拉走 @react-navigation 的 useFocusEffect：容器外的
// hook 挂法不触发 focus（与真实容器外行为一致），挂载拉取由 scope 的 mount
// effect 承担。
jest.mock('@react-navigation/native', () => ({
    useFocusEffect: () => undefined,
}));

jest.mock('../src/lib/logic/chat/chat-agent-meta', () => {
    const legacy = {
    loadChatAgentMeta: jest.fn(),
};
    return {...legacy, ChatAgentMeta: {load: legacy.loadChatAgentMeta}};
});

// hook 已切登记表取件（spec §10.4）：Services.get 接 fake-services 槽。
// loadResilient 桩返回真标签而非 ''：空串是「中途弃权（保留旧标签）」哨兵
// （2026-09-30 回滚竞态修复），写不进 meta——本套件要观测的是防抖后写入落位。
jest.mock('@/lib/service/registry', () => ({
    Services: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

import {fakeServices} from '../test-utils/fake-services';
import {SessionsService} from '../src/lib/service/chat/impl/sessions.service';
import {SessionsApi} from '../src/lib/service/chat/impl/sessions-api.service';
import {ProjectsService} from '../src/lib/service/projects/impl/projects.service';
import {ProjectLifecycleManager} from '../src/lib/manager/project-lifecycle.manager';
fakeServices('chatPromptTokens', {
    loadResilient: jest.fn(async () => ({
        ok: true as const,
        value: '1K tokens · 预估',
    })),
    isAgentRunInFlight: jest.fn(() => false),
});
fakeServices('promptUpgrade', {cancelDelay: jest.fn(), cancel: jest.fn()});
// chatProjects / chatSessions / chatSessionsApi 槽在 mountScopeHarness 内按当轮
// runtime 桥接（本套件的 runtime 是每用例独立建造的）。
// files 槽（files 行）：挂载期只建句柄不调方法（list/read 在使用时才走），给空壳工厂桩。
fakeServices('files', {sessionVfs: jest.fn(() => ({})), openWorkplace: jest.fn(() => ({}))});

const loadChatAgentMetaMock = ChatAgentMeta.load as jest.Mock;

const MOCK_META = {
    source: 'session',
    agentId: 'a1',
    agentName: 'Agent',
    modelLabel: 'Model',
    tokenLabel: '',
    hasDedicatedModel: false,
    modelSource: 'session',
};

function createDeferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
}

type Deferred<T> = ReturnType<typeof createDeferred<T>>;

/** 每个用例独立 runtime：慢查询均为受控 deferred，按调用序入列待放行。 */
function buildRuntime() {
    const pendingProjectGet: Deferred<unknown>[] = [];
    const pendingSessionsList: Deferred<unknown>[] = [];
    const pendingModelId: Deferred<string>[] = [];
    const runtime: any = {
        projects: {
            list: jest.fn(async () => [{id: 'p1', name: 'P1'}]),
            get: jest.fn(() => {
                const deferred = createDeferred<unknown>();
                pendingProjectGet.push(deferred);
                return deferred.promise;
            }),
        },
        sessions: {
            listByProject: jest.fn(() => {
                const deferred = createDeferred<unknown>();
                pendingSessionsList.push(deferred);
                return deferred.promise;
            }),
            delete: jest.fn(async () => ({ok: true, value: undefined})),
            purgeDeleted: jest.fn(async () => ({ok: true, value: 0})),
            resumeCopies: jest.fn(async () => ({ok: true, value: 0})),
            get: jest.fn(async (id: string) => ({ok: true, value: {id, projectId: 'p1'}})),
            getComposerDraftJson: jest.fn(async () => ({ok: true, value: null})),
            setComposerDraftJson: jest.fn(async () => ({ok: true, value: true})),
        },
        state: {
            getCurrentModelId: jest.fn(() => {
                const deferred = createDeferred<string>();
                pendingModelId.push(deferred);
                return deferred.promise;
            }),
        },
        sessionStreamUnitManager: {
            activeSessionIds: jest.fn((): string[] => []),
            interruptedSessionIds: jest.fn(() => new Set<string>()),
            hasActiveRun: jest.fn(() => false),
            subscribe: jest.fn(() => () => undefined),
            stop: jest.fn(() => true),
            forgetSession: jest.fn(),
        },
    };
    return {runtime, pendingProjectGet, pendingSessionsList, pendingModelId};
}

// harness 注入的 toast 记录（au/B-1 验收 c 的错误文案断言面）。
const harnessShowToast = jest.fn();

async function flushMicrotasks(rounds = 10) {
    for (let i = 0; i < rounds; i++) {
        await Promise.resolve();
    }
}

/** 挂载真实 hook；update 支持换 sessionId（inflight 复用的 key 验证）。 */
async function mountScopeHarness(
    runtime: any,
    initial: {projectId?: string; sessionId?: string},
) {
    // hook 取件全走登记表槽（spec §10.4）；三个 chat 槽：真工厂 + 本轮 runtime 桥接
    // （断言面保持打在原 jest.fn 上）。chatProjects：reloadLists 的 list/get；
    // deleteMany 不在本套件观测面。
    // 依赖拆槽（对象装配后服务无构造参数，类内取值属性查槽）：repo/core/判活订阅
    // 各面仍桥到本轮 runtime 的同一批 jest 桩，断言面保持打在原 jest.fn 上，语义不变。
    fakeServices('projectRepo', {
        list: () => runtime.projects.list(),
        get: (id: string) => runtime.projects.get(id),
        create: async () => ({ok: true as const, value: {id: 'p-new', name: 'N'}}),
        rename: async () => ({ok: true as const, value: undefined}),
        markDeleted: async () => ({ok: true as const, value: undefined}),
        copy: async () => ({ok: true as const, value: undefined}),
        listSessions: async () => ({ok: true as const, value: []}),
        listChildSessions: async () => ({ok: true as const, value: []}),
    });
    fakeServices('projects', {get: (id: string) => runtime.projects.get(id)});
    fakeServices('sessionStreamUnitManager', {
        activeSessionIds: () => runtime.sessionStreamUnitManager.activeSessionIds(),
        interruptedSessionIds: () => runtime.sessionStreamUnitManager.interruptedSessionIds(),
        hasActiveRun: jest.fn(() => false),
        subscribe: (listener: () => void) => runtime.sessionStreamUnitManager.subscribe(listener),
        stop: (sessionId: string) => runtime.sessionStreamUnitManager.stop(sessionId),
        forgetSession: (sessionId: string) => runtime.sessionStreamUnitManager.forgetSession(sessionId),
    });
    fakeServices('projectLifecycleManager', new ProjectLifecycleManager());
    fakeServices('chatProjects', new ProjectsService());
    // chatSessions：真服务类无参构造，四面依赖拆槽桥接本轮 runtime（断言面不变）。
    fakeServices('sessionRepo', {
        listByProject: (projectId: string) => runtime.sessions.listByProject(projectId),
        create: async () => ({ok: true as const, value: {id: 's-new', title: 'T'}}),
        rename: async () => ({ok: true as const, value: undefined}),
        copy: async () => ({ok: true as const, value: undefined}),
        markDeleted: (ids: readonly string[]) => runtime.sessions.delete(ids),
        resumeCopies: () => runtime.sessions.resumeCopies(),
    });
    fakeServices('sessions', runtime.sessions);
    fakeServices('notifications', {stopKeepAliveService: jest.fn()});
    fakeServices('chatSessions', new SessionsService());
    // chatSessionsApi：真服务类 + 字面量假 deps 桥接本轮 runtime。loadAgentMeta 经真
    // 实现转 ChatAgentMeta.load（已 mock 成受控 deferred，calls[2] 的 sessionId 断言
    // 面不变）；getCurrentModelId 桥到本轮 runtime.state（断言面不变）；
    // resolveModelDisplayLabel 服务 impl 还没落（hook 超前于服务，tsc TS2339 待补），
    // 替身先补恒可解析，对齐旧 runtime 通道的「指针存在」语义。
    // SessionsApi 无参化后 loadAgentMeta 的参数求值经取值属性查 agentRegistry 行：
    // load 顶层被 mock 接管（不读 deps），槽给最小假件保住取件链。
    fakeServices('agentRegistry', {resolveSessionAgentMeta: jest.fn()});
    fakeServices('chatSessionsApi', {
        ...new SessionsApi(),
        getCurrentModelId: () => runtime.state.getCurrentModelId(),
        resolveModelDisplayLabel: () => ({exists: true}),
    });
    let api: ReturnType<typeof useChatTabScope> | undefined;
    const Harness = ({
        projectId = initial.projectId,
        sessionId = initial.sessionId,
    }: {
        projectId?: string;
        sessionId?: string;
    }) => {
        api = useChatTabScope({
            appUi: undefined,
            projectId,
            sessionId,
            setCurrentProject: jest.fn(async () => undefined),
            setCurrentSession: jest.fn(async () => undefined),
            refreshScope: jest.fn(async () => undefined),
            showToast: harnessShowToast,
            navigation: {navigate: jest.fn()} as any,
        });
        return null;
    };
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(React.createElement(Harness, {}));
        await flushMicrotasks();
    });
    return {
        api: () => api!,
        update: async (props: {projectId?: string; sessionId?: string}) => {
            await act(async () => {
                renderer.update(React.createElement(Harness, props));
                await flushMicrotasks();
            });
        },
    };
}

describe('useChatTabScope 查询并行化（T-C1）', () => {
    let pendingMeta: Deferred<unknown>[];

    beforeEach(() => {
        jest.clearAllMocks();
        pendingMeta = [];
        loadChatAgentMetaMock.mockImplementation(() => {
            const deferred = createDeferred<unknown>();
            pendingMeta.push(deferred);
            return deferred.promise;
        });
    });

    // token 标签刷新已套 300ms 防抖（T-TC6）：用例内放行 meta 后链尾会挂起
    // 防抖计时，若不吸收会在测试结束后触发 setState（act 警告）。这里统一
    // 等过窗口再收尾。
    afterEach(async () => {
        await act(async () => {
            await new Promise(resolve => setTimeout(resolve, 1300));
            await flushMicrotasks();
        });
    });

    describe('reloadLists', () => {
        it('get 与 listByProject 并行发起（发起时间交叠），结果与串行版等价', async () => {
            const {runtime, pendingProjectGet, pendingSessionsList} = buildRuntime();
            const scope = await mountScopeHarness(runtime, {
                projectId: 'p1',
                sessionId: 's1',
            });

            // 挂载触发的 reloadLists：projects.list 已完成（立即 resolve），
            // get 与 listByProject 均已发起且双双挂起——get 未完成时
            // listByProject 已发起，串行版必须等 get 完成后才会发起它。
            expect(runtime.projects.list).toHaveBeenCalledTimes(1);
            expect(runtime.projects.get).toHaveBeenCalledWith('p1');
            expect(runtime.sessions.listByProject).toHaveBeenCalledWith('p1');
            expect(pendingProjectGet).toHaveLength(1);
            expect(pendingSessionsList).toHaveLength(1);

            await act(async () => {
                // 错误通道迁移二期后 get/listByProject 走 Result wire。
                pendingProjectGet[0].resolve({ok: true, value: {id: 'p1', name: 'P1'}});
                pendingSessionsList[0].resolve({
                    ok: true,
                    value: [{id: 's1', title: 'S1', updatedAtMs: 1}],
                });
                await flushMicrotasks();
            });

            const api = scope.api();
            expect(api.projects).toEqual([{id: 'p1', name: 'P1'}]);
            expect(api.currentProject).toEqual({id: 'p1', name: 'P1'});
            expect(api.sessions).toEqual([{id: 's1', title: 'S1', updatedAtMs: 1}]);
        });

        it('失败语义保持：get 失败不阻断 sessions；listByProject 失败 reloadLists 返回 err 且不覆盖 sessions', async () => {
            const {runtime, pendingProjectGet, pendingSessionsList} = buildRuntime();
            const scope = await mountScopeHarness(runtime, {
                projectId: 'p1',
                sessionId: 's1',
            });

            // 第一轮成功，sessions 落两条。
            await act(async () => {
                pendingProjectGet[0].resolve({ok: true, value: {id: 'p1', name: 'P1'}});
                pendingSessionsList[0].resolve({
                    ok: true,
                    value: [
                        {id: 's1', title: 'S1', updatedAtMs: 1},
                        {id: 's2', title: 'S2', updatedAtMs: 2},
                    ],
                });
                await flushMicrotasks();
            });
            expect(scope.api().sessions).toHaveLength(2);

            // get 失败轮：meta 置 undefined、sessions 照常刷新（原语义）。
            await act(async () => {
                void scope
                    .api()
                    .reloadLists()
                    .catch(() => undefined);
                await flushMicrotasks(3);
                // 错误通道迁移二期后「get 失败」是已知失败走 Result.err（未知异常才 reject）。
                pendingProjectGet[1].resolve({
                    ok: false,
                    error: new Error('get failed'),
                });
                pendingSessionsList[1].resolve({
                    ok: true,
                    value: [{id: 's3', title: 'S3', updatedAtMs: 3}],
                });
                await flushMicrotasks();
            });
            expect(scope.api().currentProject).toBeUndefined();
            expect(scope.api().sessions).toEqual([
                {id: 's3', title: 'S3', updatedAtMs: 3},
            ]);

            // listByProject 失败轮：reloadLists 以 Result.err 落回（Result 统一返回
            // 风格，不再 throw）、meta 已落、sessions 不覆盖。
            let reloaded!: {ok: boolean};
            await act(async () => {
                const reloading = scope.api().reloadLists().then(result => {
                    reloaded = result;
                });
                await flushMicrotasks(3);
                pendingProjectGet[2].resolve({ok: true, value: {id: 'p1', name: 'P1'}});
                pendingSessionsList[2].resolve({ok: false as const, error: new Error('list failed')});
                await reloading;
                await flushMicrotasks();
            });
            expect(reloaded.ok).toBe(false);
            // get 的结果已先行落位（原语义：meta 更新不因 sessions 失败回滚）。
            expect(scope.api().currentProject).toEqual({id: 'p1', name: 'P1'});
            expect(scope.api().sessions).toEqual([
                {id: 's3', title: 'S3', updatedAtMs: 3},
            ]);
        });
    });

    describe('refreshChatMeta', () => {
        it('getCurrentModelId 与 loadChatAgentMeta 并行发起（发起时间交叠），落位结果与串行版等价', async () => {
            const {runtime, pendingModelId} = buildRuntime();
            const scope = await mountScopeHarness(runtime, {
                projectId: 'p1',
                sessionId: 's1',
            });

            // 挂载触发的 refreshChatMeta：两路均已发起且挂起——getCurrentModelId
            // 未完成时 loadChatAgentMeta 已发起，串行版必须等它完成才会发起后者。
            expect(runtime.state.getCurrentModelId).toHaveBeenCalledTimes(1);
            expect(loadChatAgentMetaMock).toHaveBeenCalledTimes(1);
            expect(pendingModelId).toHaveLength(1);
            expect(pendingMeta).toHaveLength(1);

            await act(async () => {
                pendingModelId[0].resolve({ok: true as const, value: 'openai/gpt-4o-mini'});
                pendingMeta[0].resolve({ok: true, value: MOCK_META});
                await flushMicrotasks();
            });

            const api = scope.api();
            expect(api.hasWorkspaceModel).toBe(true);
            expect(api.agentMeta?.source).toBe('session');
            expect(api.agentMeta?.agentName).toBe('Agent');
            expect(api.agentMeta?.modelLabel).toBe('Model');
            // 成功链尾随的 token 标签刷新已套 300ms 防抖（T-TC6）：meta 落位时
            // 仍是占位 '…'，trailing 窗口过后（mock 立即返回真标签）标签才落位。
            expect(api.agentMeta?.tokenLabel).toBe('…');
            await act(async () => {
                await new Promise(resolve => setTimeout(resolve, 1300));
                await flushMicrotasks();
            });
            expect(scope.api().agentMeta?.tokenLabel).toBe('1K tokens · 预估');
        });

        it('在途重入合并为一轮（首屏三触发去重）；落定后新调用新起一轮', async () => {
            const {runtime, pendingModelId} = buildRuntime();
            const scope = await mountScopeHarness(runtime, {
                projectId: 'p1',
                sessionId: 's1',
            });
            // 挂载已发起第一轮（双双挂起中）。
            expect(loadChatAgentMetaMock).toHaveBeenCalledTimes(1);

            // 模拟首屏三处触发在同一挂载周期内重入：在途时连调两次。
            await act(async () => {
                void scope
                    .api()
                    .refreshChatMeta()
                    .catch(() => undefined);
                void scope
                    .api()
                    .refreshChatMeta()
                    .catch(() => undefined);
                await flushMicrotasks();
            });
            // 同参在途复用：与挂载那次合并，仍只有一轮查询。
            expect(loadChatAgentMetaMock).toHaveBeenCalledTimes(1);
            expect(runtime.state.getCurrentModelId).toHaveBeenCalledTimes(1);

            // 放行第一轮，状态落位（modelId 为空 → 无工作区模型）。
            await act(async () => {
                pendingModelId[0].resolve({ok: true as const, value: ''});
                pendingMeta[0].resolve({ok: true, value: MOCK_META});
                await flushMicrotasks();
            });
            expect(scope.api().hasWorkspaceModel).toBe(false);
            expect(scope.api().agentMeta?.agentName).toBe('Agent');

            // 落定后无 inflight：再次调用（如重新聚焦）正常新起一轮。
            await act(async () => {
                const refreshing = scope.api().refreshChatMeta();
                await flushMicrotasks(3);
                expect(loadChatAgentMetaMock).toHaveBeenCalledTimes(2);
                pendingModelId[1].resolve({ok: true as const, value: 'openai/gpt-4o-mini'});
                pendingMeta[1].resolve({ok: true, value: MOCK_META});
                await refreshing;
                await flushMicrotasks();
            });
            expect(scope.api().hasWorkspaceModel).toBe(true);
        });

        it('参数变化不复用旧 inflight：切换会话后新会话的刷新立即发起', async () => {
            const {runtime, pendingModelId} = buildRuntime();
            const scope = await mountScopeHarness(runtime, {
                projectId: 'p1',
                sessionId: 's1',
            });
            // s1 轮挂起中。
            expect(loadChatAgentMetaMock).toHaveBeenCalledTimes(1);
            expect(loadChatAgentMetaMock.mock.calls[0][2]).toBe('s1');

            // 切到 s2：key 变化，不复用 s1 的在途 promise，立即发起 s2 轮。
            await scope.update({sessionId: 's2'});
            expect(loadChatAgentMetaMock).toHaveBeenCalledTimes(2);
            expect(loadChatAgentMetaMock.mock.calls[1][2]).toBe('s2');

            // 两轮各自放行，最终态由 s2 轮落位。
            await act(async () => {
                pendingModelId[0].resolve({ok: true as const, value: ''});
                pendingModelId[1].resolve({ok: true as const, value: 'openai/gpt-4o-mini'});
                pendingMeta[0].resolve({ok: true, value: MOCK_META});
                pendingMeta[1].resolve({ok: true, value: {...MOCK_META, agentName: 'Agent-2'}});
                await flushMicrotasks();
            });
            expect(scope.api().agentMeta?.agentName).toBe('Agent-2');
        });

        // au/B-1 验收 c（cr-fix-spec 条目 4）：meta 加载失败后回到未加载
        // （undefined → 锁定/占位）态并提示错误，绝不回退 source:'none' 占位
        // 冒充「已删待重选」；au/C-orch-2 的 ChatError 场景即落在这条路径。
        it('失败后 agentMeta 置 undefined（锁定/占位）并弹错误文案，不冒充已删待重选', async () => {
            const {runtime, pendingModelId} = buildRuntime();
            const scope = await mountScopeHarness(runtime, {
                projectId: 'p1',
                sessionId: 's1',
            });
            // 第一轮成功落位：证明后续 undefined 是失败回退、不是初始态巧合。
            await act(async () => {
                pendingModelId[0].resolve({ok: true as const, value: 'openai/gpt-4o-mini'});
                pendingMeta[0].resolve({ok: true, value: MOCK_META});
                await flushMicrotasks();
            });
            expect(scope.api().agentMeta?.agentName).toBe('Agent');

            // 第二轮（重新聚焦触发）meta 查询失败：回落未加载锁定态。
            harnessShowToast.mockClear();
            await act(async () => {
                void scope
                    .api()
                    .refreshChatMeta()
                    .catch(() => undefined);
                await flushMicrotasks(3);
                pendingModelId[1].resolve({ok: true as const, value: 'openai/gpt-4o-mini'});
                pendingMeta[1].resolve({ok: false as const, error: new Error('chat config broken')});
                await flushMicrotasks();
            });
            expect(scope.api().agentMeta).toBeUndefined();
            expect(harnessShowToast).toHaveBeenCalledWith(
                '智能体信息加载失败：chat config broken',
                {kind: 'error'},
            );
        });
    });
});
