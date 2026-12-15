/**
 * T-M10：批量删除的状态机（useChatTabScope 经 sessionsService + sessionActions）。
 * - 确认删除成功：core delete 恰一次（整批 id 一次传入）、选中项全部消失、
 *   批选退出；删除的 id 含当前会话时 chatSubview 复位 'sessions'。
 * - SESSION_BUSY：提示带会话名，列表不变、批选不退出（可重试）。
 * - 删除成功但重拉失败：只发一条失败提示（不与成功文案连发、不说「删除失败」），
 *   批选退出。
 * 服务替身经登记表槽（spec §10.1）：chatSessions 用真工厂桥接 mock 桩，其余槽给
 * 字面量替身；被测 hook、toast-message、session view cache 均用真实实现。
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
// chatSessions 槽：真服务 + mockRuntime.sessions 同一批 jest 桩桥接成 repo 形态
// （chatSessions 行改造后 list/remove 走 sessionRepository，删除守卫走 manager 判活口）——
// 断言面保持打在原 jest.fn 上，语义不变。转发箭头延迟解引用（本装配早于 mockRuntime 声明）。
// 依赖拆四槽（对象装配后服务无构造参数，类内取值属性查槽）：repo / 判活订阅 / 草稿口 /
// 保活四面仍桥到 mockRuntime 的同一批 jest 桩，断言面保持打在原 jest.fn 上，语义不变。
fakeServices('sessionRepository', {
    listByProject: (projectId: string) => mockRuntime.sessions.listByProject(projectId),
    create: async () => ({ok: true as const, value: {id: 's-new', title: 'T'}}),
    rename: async () => ({ok: true as const, value: undefined}),
    copy: async () => ({ok: true as const, value: undefined}),
    markDeleted: (ids: readonly string[]) => mockRuntime.sessions.delete(ids),
    resumeCopies: () => mockRuntime.sessions.resumeCopies(),
});
fakeServices('sessionStreamUnitManager', {
    activeSessionIds: () => mockRuntime.sessionStreamUnitManager.activeSessionIds(),
    interruptedSessionIds: () => mockRuntime.sessionStreamUnitManager.interruptedSessionIds(),
    hasActiveRun: jest.fn(() => false),
    subscribe: (listener: () => void) => mockRuntime.sessionStreamUnitManager.subscribe(listener),
    stop: (key: string) => mockRuntime.sessionStreamUnitManager.stop(key),
    forgetSession: (sessionId: string) => mockRuntime.sessionStreamUnitManager.forgetSession(sessionId),
});
// 草稿持久层读写的 core 会话口（ChatComposerDraft.clear 的注入缝）。
fakeServices('sessions', {getComposerDraftJson: jest.fn(async () => null), setComposerDraftJson: jest.fn(async () => undefined)} as never);
// 删除后的保活清场。
fakeServices('notifications', {stopKeepAliveService: jest.fn(async () => undefined)} as never);
fakeServices('chatSessions', new SessionsService());
// files 槽（files 行）：挂载期只建句柄不调方法（list/read 在使用时才走），给空壳工厂桩。
fakeServices('files', {sessionVfs: jest.fn(() => ({})), openWorkplace: jest.fn(() => ({}))});
// chatSessionsApi 槽：挂载即拉 meta（loadAgentMeta）与当前模型可用性
// （getCurrentModelId + resolveModelDisplayLabel），成功路径让 meta 链真实走通；
// meta 形状同上方 chat-agent-meta mock 的返回，模型可用性对齐删除前的 state 桩。
fakeServices('chatSessionsApi', {
    loadAgentMeta: jest.fn(async () => ({ok: true as const, value: {source: 'session', agentId: 'a1', agentName: 'Agent', modelLabel: 'Model', tokenLabel: '', hasDedicatedModel: false, modelSource: 'session'}})),
    getCurrentModelId: jest.fn(async () => ({ok: true as const, value: 'openai/gpt-4o-mini'})),
    resolveModelDisplayLabel: jest.fn(async () => ({exists: true, label: 'gpt-4o-mini'})),
});
const deletedBatches: string[][] = [];

const sessionRows = () => [
    {id: 's1', title: 'S1', updatedAtMs: 1},
    {id: 's2', title: 'S2', updatedAtMs: 2},
    {id: 's3', title: 'S3', updatedAtMs: 3},
];

// 错误通道迁移二期后 core 会话口走 Result；delete 是批量签名（整批 id 一次传入）。
// registry 迁移后 hook 只经登记行取件：这里只剩 chatSessions 槽转发用的两组 jest 桩
// （sessions repo 三口 + sessionStreamUnitManager 判活/订阅面），不再是完整 runtime。
const mockRuntime: any = {
    sessions: {
        listByProject: jest.fn(async () => ({ok: true, value: sessionRows()})),
        delete: jest.fn(async (ids: string[]) => {
            deletedBatches.push(ids);
            return {ok: true, value: undefined};
        }),
        resumeCopies: jest.fn(async () => ({ok: true, value: 0})),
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

const mockShowToast = jest.fn();
const mockRefreshScope = jest.fn(async () => undefined);

async function mountScope(): Promise<() => ReturnType<typeof useChatTabScope>> {
    let api: ReturnType<typeof useChatTabScope> | undefined;
    function Harness() {
        api = useChatTabScope({
            appUi: undefined,
            projectId: 'p1',
            sessionId: 's1',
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
    // 读函数而非快照：batch/deleteIds 是 hook state，断言要读最新渲染。
    return () => api!;
}

/** 进批量态并勾选 ids，停在删除确认框（requestDelete 已置 deleteIds）。 */
async function selectForBatchDelete(getApi: () => ReturnType<typeof useChatTabScope>, ids: string[]) {
    // 勾选与「点删除」拆两拍：勾选的 setState 要先随 act 提交进渲染，
    // 批量头读到的 selectedIds 才是勾选结果（同拍连读拿到的是旧渲染集合）。
    await act(async () => {
        getApi().sessionActions.batch.enter();
        for (const id of ids) {
            getApi().sessionActions.batch.toggle(id);
        }
    });
    await act(async () => {
        getApi().sessionActions.requestDelete([...getApi().sessionActions.batch.selectedIds]);
    });
}

beforeEach(() => {
    jest.clearAllMocks();
    deletedBatches.length = 0;
    mockRuntime.sessions.listByProject.mockImplementation(async () => ({ok: true, value: sessionRows()}));
    mockRuntime.sessions.delete.mockImplementation(async (ids: string[]) => {
        deletedBatches.push(ids);
        return {ok: true, value: undefined};
    });
});

afterEach(async () => {
    await act(async () => {
        for (const renderer of mounted.splice(0)) {
            renderer.unmount();
        }
    });
});

describe('useChatTabScope 批量删除（T-M10）', () => {
    it('确认删除成功：core delete 恰一次整批 id、选中项全部消失、批选退出、刷新执行', async () => {
        const getApi = await mountScope();
        await selectForBatchDelete(getApi, ['s1', 's2']);
        expect(getApi().sessionActions.batch.active).toBe(true);
        expect(getApi().sessionActions.deleteIds).toEqual(['s1', 's2']);

        // 确认后列表数据源变为「只剩 s3」（删除标记已生效的重拉结果）。
        mockRuntime.sessions.listByProject.mockImplementation(async () => ({
            ok: true,
            value: sessionRows().filter(row => row.id === 's3'),
        }));
        await act(async () => {
            await getApi().sessionActions.confirmDelete();
        });

        expect(mockRuntime.sessions.delete).toHaveBeenCalledTimes(1);
        expect(deletedBatches).toEqual([['s1', 's2']]);
        // 选中项全部消失：删除成功后重拉，列表只剩未删的 s3。
        expect(getApi().sessions.map(row => row.id)).toEqual(['s3']);
        expect(getApi().sessionActions.batch.active).toBe(false);
        expect(mockRefreshScope).toHaveBeenCalledTimes(1);
        // 只有「删除完成」的成功提示，没有任何失败提示。
        expect(mockShowToast).toHaveBeenCalledTimes(1);
    });

    it('SESSION_BUSY：提示带会话名，列表不变、批选不退出', async () => {
        const getApi = await mountScope();
        mockRuntime.sessions.delete.mockImplementation(async () => ({
            ok: false as const,
            error: new AppError('SESSION_BUSY', {id: 's2'}),
        }));
        await selectForBatchDelete(getApi, ['s1', 's2']);
        expect(getApi().sessionActions.batch.active).toBe(true);

        await act(async () => {
            await getApi().sessionActions.confirmDelete();
        });

        expect(mockRuntime.sessions.delete).toHaveBeenCalledTimes(1);
        // 守卫提示带被拒会话的名字（{name} 由 s2 的标题填）。
        expect(mockShowToast).toHaveBeenCalledTimes(1);
        expect(mockShowToast).toHaveBeenCalledWith(expect.stringContaining('S2'));
        // 整批失败：列表一个都没少。
        expect(getApi().sessions.map(row => row.id)).toEqual(['s1', 's2', 's3']);
        // 批选不退出：用户可以直接重试剩余项。
        expect(getApi().sessionActions.batch.active).toBe(true);
    });

    it('删除成功但重拉失败：只发一条失败提示（不说「删除失败」、不发成功文案），批选退出', async () => {
        const getApi = await mountScope();
        await selectForBatchDelete(getApi, ['s1', 's2']);
        // 删除本体成功；删除后的重拉（listByProject）失败，列表停留删除前的旧数据。
        mockRuntime.sessions.listByProject.mockImplementation(async () => ({
            ok: false as const,
            error: new AppError('CHAT_CONFLICT', {detail: 'list failed'}),
        }));
        await act(async () => {
            await getApi().sessionActions.confirmDelete();
        });

        expect(mockRuntime.sessions.delete).toHaveBeenCalledTimes(1);
        // 单条 toast 且是失败提示：ToastHost 单条覆盖，失败与成功连发会互相顶掉；
        // 删除已标记成功，「删除失败」文案与实情相反，两种都不允许出现。
        expect(mockShowToast).toHaveBeenCalledTimes(1);
        const message = String(mockShowToast.mock.calls[0]?.[0]);
        expect(message).toContain('操作失败');
        expect(message).not.toContain('删除失败');
        expect(message).not.toContain('已删除会话');
        // 删除本体已成功：批选退出，用户不困在批量态。
        expect(getApi().sessionActions.batch.active).toBe(false);
    });

    it('删除的 id 含当前会话：成功后 chatSubview 复位 sessions；不含则保持 conversation', async () => {
        const getApi = await mountScope();

        await act(async () => {
            getApi().setChatSubview('conversation');
            getApi().sessionActions.requestDelete(['s1']);
        });
        await act(async () => {
            await getApi().sessionActions.confirmDelete();
        });
        expect(getApi().chatSubview).toBe('sessions');

        // 对照组：删的不是当前会话，视图不被动复位。
        await act(async () => {
            getApi().setChatSubview('conversation');
            getApi().sessionActions.requestDelete(['s2']);
        });
        await act(async () => {
            await getApi().sessionActions.confirmDelete();
        });
        expect(getApi().chatSubview).toBe('conversation');
    });
});
