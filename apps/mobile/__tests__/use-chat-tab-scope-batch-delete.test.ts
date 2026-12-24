/**
 * T-M10：批量删除的状态机（useChatTabScope 经 sessionService + sessionActions）。
 * - 确认删除成功：core delete 恰一次（整批 id 一次传入）、选中项全部消失、
 *   批选退出；删除的 id 含当前会话时 chatSubview 复位 'sessions'。
 * - SESSION_BUSY：提示带会话名，列表不变、批选不退出（可重试）。
 * 服务替身经登记表槽（spec §10.1）：sessionService / projectService 槽用字面量替身
 * 桥接 mock 桩（sessionService 在删除成功后通知变更监听者，模拟核心事件驱动重拉）；
 * 被测 hook、toast-message、session view cache 均用真实实现。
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
fakeServices('chatPromptTokens', {loadResilient: jest.fn(async () => ''), isAgentRunInFlight: jest.fn(() => false)});
fakeServices('promptUpgrade', {cancelDelay: jest.fn(), cancel: jest.fn()});
// projectService 槽（useChatTabScope 取件）：项目清单与变更通知。
fakeServices('projectService', {
    list: jest.fn(async () => ({ok: true as const, value: [{id: 'p1', name: 'P1'}]})),
    getById: jest.fn(async () => ({ok: true as const, value: {id: 'p1', name: 'P1'}})),
    create: jest.fn(async () => ({ok: true as const, value: {id: 'p-new', name: 'N'}})),
    rename: jest.fn(async () => ({ok: true as const, value: {id: 'p1', name: 'N'}})),
    copy: jest.fn(async () => ({ok: true as const, value: {id: 'p-copy', name: 'N'}})),
    deleteByIds: jest.fn(async () => ({ok: true as const, value: undefined})),
    subscribeChanges: jest.fn(() => () => undefined),
});
// sessionService 槽（手机端单服务收口后 useSessionList / useSessionActions 经此取件）：
// 会话列表拉取、删除与变更订阅桥到 mockRuntime.sessions 的同一批 jest 桩；删除成功后
// 通知监听者（对应生产里核心发 SESSION:DELETE 事件、服务转成「清单变了」触发列表重拉），
// 断言面保持打在原 jest.fn 上，语义不变。转发延迟解引用（本装配早于 mockRuntime 声明）。
const sessionChangeListeners = new Set<() => void>();
fakeServices('sessionService', {
    listByProject: (projectId: string) => mockRuntime.sessions.listByProject(projectId),
    // 生产清单加载已切 queryByParams（顶层会话 = parentSessionId:null），转发到同一 listByProject 桩。
    queryByParams: (params: {projectId: string}) => mockRuntime.sessions.listByProject(params.projectId),
    create: jest.fn(async () => ({ok: true as const, value: {id: 's-new', title: 'T'}})),
    rename: jest.fn(async () => ({ok: true as const, value: {id: 's1', title: 'S1'}})),
    copy: jest.fn(async () => ({ok: true as const, value: {id: 's-copy', title: 'T'}})),
    // 生产删除已切 deleteByParams（收 SessionDeleteParams {ids}），转发到同一 delete 桩。
    deleteByParams: async ({ids}: {ids: readonly string[]}) => {
        const removed = await mockRuntime.sessions.delete(ids);
        if (removed.ok) {
            for (const listener of sessionChangeListeners) {
                listener();
            }
        }
        return removed;
    },
    stop: jest.fn(() => ({ok: true as const, value: undefined})),
    hasActiveRun: jest.fn(() => false),
    activity: () => ({activeIds: new Set<string>(), interruptedIds: new Set<string>(), subscribe: () => () => undefined}),
    subscribeChanges: (listener: () => void) => {
        sessionChangeListeners.add(listener);
        return () => {
            sessionChangeListeners.delete(listener);
        };
    },
});
// eventService 槽：useChatTabScope 经 useSessionList 用 subscribeSessionChanges 订阅会话
// 变化、经 subscribeProjectChanges 订阅项目变化。把会话订阅接进 sessionChangeListeners，
// deleteByParams 成功后的通知才能驱动 useSessionList 重拉（生产即事件总线 → EventService）。
fakeServices('eventService', {
    subscribeProjectChanges: jest.fn(() => () => undefined),
    subscribeSessionChanges: (listener: () => void) => {
        sessionChangeListeners.add(listener);
        return () => {
            sessionChangeListeners.delete(listener);
        };
    },
    subscribeTransfers: jest.fn(() => () => undefined),
});
// vfsService 槽（useChatTabScope 渲染期取件）：本套件不点聊天链接，给空结果桩。
fakeServices('vfsService', {ls: jest.fn(async () => ({ok: true as const, value: []})), tree: jest.fn(async () => ({ok: true as const, value: []}))});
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
// registry 迁移后 hook 只经登记行取件：这里只剩 sessionService 槽转发用的 jest 桩
// （sessions 的列表与删除两口），不再是完整 runtime。
const mockRuntime: any = {
    sessions: {
        listByProject: jest.fn(async () => ({ok: true, value: sessionRows()})),
        delete: jest.fn(async (ids: string[]) => {
            deletedBatches.push(ids);
            return {ok: true, value: undefined};
        }),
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
    sessionChangeListeners.clear();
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
