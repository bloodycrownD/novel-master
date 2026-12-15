/**
 * T-AM1-1/2：会话删除链路必须补调 `sessionStreamUnitManager.forgetSession`。
 *（新链路：标记 → deleteFlow 后台逐个 evict → SessionLifecycleManager.evict
 * 集中清内存；观测面仍是 forgetSession 的调用参数序列。）
 *
 * 病灶（历史）：`forgetSession` 的 JSDoc 明写「会话删除链路调用」，
 * 但生产调用方为 0 ⇒ 用户删了会话，manager 里四张常驻表（idleMessageViews /
 * settledProjections / pendingChildParentByChild / units 活跃 refcount）全部残留，
 * 其中 idleMessageViews 存的是**消息全文深拷贝**——会话已从库里删掉、UI 上也看不到了，
 * 内存里还留着。
 *
 * 夹具从 use-chat-tab-scope-batch-delete.test.ts 整份复制（同样的 mock runtime 骨架、
 * 同样的 chat-agent-meta / chat-prompt-tokens mock）。独立成文件的原因：jest 的
 * `jest.mock` 按文件隔离，塞进既有文件会与它自己的期望族交织。
 *
 * 观测面是 `forgetSession` 的**调用参数序列**（注入缝，与实现同源且可注入），
 * 不是「map 里没有这个 key」这种可被实现换形态绕开的弱观测。
 */
import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {AppError} from '@novel-master/core/common';
import {useChatTabScope} from '@/lib/hooks/chat/useChatTabScope';

/** 本文件挂过的 renderer；统一在 afterEach 里于 act 内卸载。 */
const mounted: TestRenderer.ReactTestRenderer[] = [];

// useSessionList 的聚焦重拉走 @react-navigation 的 useFocusEffect：容器外的
// hook 挂法不触发 focus（与真实容器外行为一致），挂载拉取由 scope 的 mount
// effect 承担。
jest.mock('@react-navigation/native', () => ({
    useFocusEffect: () => undefined,
}));

jest.mock('../src/lib/logic/chat/chat-agent-meta', () => {
    const legacy = {
        // Result 形状（与 scope 消费契约对齐）：裸对象会被 !meta.ok 判成加载失败。
        loadChatAgentMeta: jest.fn(async () => ({
            ok: true,
            value: {
                source: 'session',
                agentId: 'a1',
                agentName: 'Agent',
                modelLabel: 'Model',
                tokenLabel: '',
                hasDedicatedModel: false,
                modelSource: 'session',
            },
        })),
    };
    return {...legacy, ChatAgentMeta: {load: legacy.loadChatAgentMeta}};
});

// hook 已切登记表取件（spec §10.4）：Container.get 接 fake-services 槽，
// chatPromptTokens / promptUpgrade 两槽承接树内取用（卸载 cleanup 会取 promptUpgrade）。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

import {fakeServices} from '../test-utils/fake-services';
import {SessionsService} from '../src/lib/service/sessions/impl/sessions.service';
fakeServices('chatPromptTokens', {loadResilient: jest.fn(async () => ''), isAgentRunInFlight: jest.fn(() => false)});
fakeServices('promptUpgrade', {cancelDelay: jest.fn(), cancel: jest.fn()});
fakeServices('chatProjects', {
    list: jest.fn(async () => [{id: 'p1', name: 'P1'}]),
    getById: jest.fn(async () => ({ok: true as const, value: {id: 'p1', name: 'P1'}})),
    create: jest.fn(async () => ({ok: true as const, value: {id: 'p-new', name: 'N'}})),
    rename: jest.fn(async () => ({ok: true as const, value: {id: 'p1', name: 'N'}})),
    copy: jest.fn(async () => ({ok: true as const, value: {id: 'p-copy', name: 'N'}})),
    deleteByIds: jest.fn(async () => ({ok: true as const, value: undefined})),
});
// chatSessions 槽：真服务类 + mockRuntime.sessions 同一批 jest 桩桥接成 repo 形态
// （chatSessions 行改造后 list/remove 走 sessionRepository，删除守卫走 manager 判活口）——
// 断言面保持打在原 jest.fn 上，语义不变。转发箭头延迟解引用（本装配早于 mockRuntime 声明）。
// 依赖拆四槽（对象装配后服务无构造参数，类内取值属性查槽）：repo / 判活订阅 / 草稿口 /
// 保活四面仍桥到 mockRuntime 的同一批 jest 桩，断言面保持打在原 jest.fn 上，语义不变。
fakeServices('sessionRepository', {
    listByProject: (...args: any[]) => mockRuntime.sessions.listByProject(...args),
    create: async () => ({ok: true as const, value: {id: 's-new', title: 'T'}}),
    rename: async () => ({ok: true as const, value: undefined}),
    copy: async () => ({ok: true as const, value: undefined}),
    markDeleted: (...args: any[]) => mockRuntime.sessions.delete(...args),
    resumeCopies: () => mockRuntime.sessions.resumeCopies(),
});
fakeServices('sessionStreamUnitManager', {
    activeSessionIds: () => mockRuntime.sessionStreamUnitManager.activeSessionIds(),
    interruptedSessionIds: () => mockRuntime.sessionStreamUnitManager.interruptedSessionIds(),
    hasActiveRun: jest.fn(() => false),
    subscribe: (listener: () => void) => mockRuntime.sessionStreamUnitManager.subscribe(listener),
    stop: (sessionId: string) => mockRuntime.sessionStreamUnitManager.stop(sessionId),
    forgetSession: (sessionId: string) => mockRuntime.sessionStreamUnitManager.forgetSession(sessionId),
});
fakeServices('sessions', {
    getComposerDraftJson: (...args: any[]) => mockRuntime.sessions.getComposerDraftJson(...args),
    setComposerDraftJson: (...args: any[]) => mockRuntime.sessions.setComposerDraftJson(...args),
});
fakeServices('notifications', {stopKeepAliveService: jest.fn()});
fakeServices('chatSessions', new SessionsService());
// files 槽（files 行）：挂载期只建句柄不调方法（list/read 在使用时才走），给空壳工厂桩。
fakeServices('files', {sessionVfs: jest.fn(() => ({})), openWorkplace: jest.fn(() => ({}))});
const sessionRows = () => [
    {id: 'p1s1', title: 'S1', updatedAtMs: 1},
    {id: 'p1s2', title: 'S2', updatedAtMs: 2},
];

// 错误通道迁移二期后 core 会话口走 Result；delete 是批量签名。
const mockRuntime: any = {
    projects: {
        list: jest.fn(async () => [{id: 'p1', name: 'P1'}]),
        get: jest.fn(async () => ({ok: true, value: {id: 'p1', name: 'P1'}})),
    },
    sessions: {
        listByProject: jest.fn(async () => ({ok: true, value: sessionRows()})),
        delete: jest.fn(async () => ({ok: true, value: undefined})),
        purgeDeleted: jest.fn(async () => ({ok: true, value: 0})),
        resumeCopies: jest.fn(async () => ({ok: true, value: 0})),
        get: jest.fn(async (id: string) => ({ok: true, value: {id, projectId: 'p1'}})),
        getComposerDraftJson: jest.fn(async () => ({ok: true, value: null})),
        setComposerDraftJson: jest.fn(async () => ({ok: true, value: true})),
    },
    state: {
        getCurrentModelId: jest.fn(async () => ({
            ok: true as const,
            value: 'openai/gpt-4o-mini',
        })),
    },
    sessionStreamUnitManager: {
        activeSessionIds: jest.fn((): string[] => []),
        interruptedSessionIds: jest.fn(() => new Set<string>()),
        hasActiveRun: jest.fn(() => false),
        subscribe: jest.fn(() => () => undefined),
        stop: jest.fn(() => true),
        forgetSession: jest.fn(),
    },
    vfs: jest.fn(() => ({})),
    workplace: Object.assign(jest.fn(() => ({})), {forProject: () => ({}), forSession: () => ({})}),
};

const mockShowToast = jest.fn();
const mockRefreshScope = jest.fn(async () => undefined);

/**
 * 挂载并**在 act 内排空**挂载即发起的异步读。
 *
 * ⚠️ useChatTabScope 挂载即发起 refreshChatMeta / 会话列表拉取两路异步读，
 * 它们的 setState 若落在 act 之外 ⇒ jest 收尾时刷
 * 「An update to Harness inside a test was not wrapped in act(...)」。
 * ⚠️ 渲染器另存在 `mounted` 里，由 afterEach 统一于 act 内卸载（原来从不卸载）。
 */
async function mountScope(): Promise<() => ReturnType<typeof useChatTabScope>> {
    // hook 的 runtime/sessions 形参已退役，取件全走登记表（上方 registry mock + fake-services 槽），
    // 测试不再注入运行时。
    let api: ReturnType<typeof useChatTabScope> | undefined;
    function Harness() {
        api = useChatTabScope({
            appUi: undefined,
            projectId: 'p1',
            sessionId: 'p1s1',
            setCurrentProject: jest.fn(async () => undefined),
            setCurrentSession: jest.fn(async () => undefined),
            refreshScope: mockRefreshScope,
            showToast: mockShowToast,
            navigation: {navigate: jest.fn()} as any,
        });
        return null;
    }
    await act(async () => {
        mounted.push(TestRenderer.create(React.createElement(Harness)));
    });
    // 读函数而非快照：confirmDelete 闭包里的 deleteIds 是 hook state，要读最新渲染。
    return () => api!;
}

/** 等后台的清内存（deleteFlow 的 void async evict 链）跑完。 */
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

beforeEach(() => {
    jest.clearAllMocks();
    mockRuntime.sessionStreamUnitManager.activeSessionIds.mockImplementation(() => []);
    mockRuntime.sessions.delete.mockImplementation(async () => ({ok: true, value: undefined}));
});

afterEach(async () => {
    await act(async () => {
        for (const renderer of mounted.splice(0)) {
            renderer.unmount();
        }
    });
});

function forgottenIds(): string[] {
    return mockRuntime.sessionStreamUnitManager.forgetSession.mock.calls.map(
        (call: unknown[]) => call[0] as string,
    );
}

/** 走完整确认链：requestDelete 置确认框 → confirmDelete 提交。 */
async function requestAndConfirmDelete(getApi: () => ReturnType<typeof useChatTabScope>, ids: string[]) {
    await act(async () => {
        getApi().sessionActions.requestDelete(ids);
    });
    await act(async () => {
        await getApi().sessionActions.confirmDelete();
    });
}

describe('AM-1 删除链路补调 forgetSession', () => {
    it('T-AM1-1 单个删除成功 → forgetSession(id) 恰一次；删除失败 → 零次', async () => {
        const getApi = await mountScope();
        await requestAndConfirmDelete(getApi, ['s9']);
        await waitFor(() => forgottenIds().length >= 1);
        expect(forgottenIds()).toEqual(['s9']);

        // 失败路径不得误清：core 守卫拒绝（SESSION_BUSY）⇒ forget 零次
        //（否则会清掉还活着的会话状态）。
        mockRuntime.sessionStreamUnitManager.forgetSession.mockClear();
        mockRuntime.sessions.delete.mockImplementation(async () => ({
            ok: false as const,
            error: new AppError('SESSION_BUSY', {id: 's10'}),
        }));
        await requestAndConfirmDelete(getApi, ['s10']);
        await act(async () => {
            await new Promise(resolve => setTimeout(resolve, 0));
        });
        expect(mockRuntime.sessionStreamUnitManager.forgetSession).not.toHaveBeenCalled();
    });

    it('T-AM1-2 批量删除成功 → 标记整批后每个 id 各 forget 一次', async () => {
        const getApi = await mountScope();
        await requestAndConfirmDelete(getApi, ['p1s1', 'p1s2']);
        await waitFor(() => forgottenIds().length >= 2);
        // core delete 恰一次、整批 id 一次传入；evict 链对整批逐个遗忘。
        expect(mockRuntime.sessions.delete.mock.calls).toEqual([[['p1s1', 'p1s2']]]);
        expect(forgottenIds().sort()).toEqual(['p1s1', 'p1s2']);
    });
});
