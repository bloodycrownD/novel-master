/**
 * T-FEPar-4：openFileEditor(session) 必须在 navigate **之前**写入保存回调。
 *
 * 病灶（N-P1-03）：回调原先挂在路由 params 上（不可序列化），且 8 个 navigate
 * 调用点一处都没传 ⇒ 恒 no-op。修法把它改成模块级单例，写入时序就成了新的
 * 正确性依赖：navigate 触发挂载、挂载时 take——晚一步就取到 null。
 *
 * 观测面：在 navigate 的 mock 内当场 take 一次并记录取到的值 ⇒
 * 「navigate 被调用前回调已在位」这件事被直接锁住，不依赖 UI 文案。
 */
import {beforeEach, describe, expect, it, jest} from '@jest/globals';
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {useChatTabScope} from '@/lib/hooks/chat/useChatTabScope';
import {RuntimeHolder} from '@/lib/service/runtime-holder';
import {fileEditorOnSessionVfsSavedSlot} from '@/lib/hooks/files/file-editor-saved-callback';

// useSessionList 的聚焦重拉走 @react-navigation 的 useFocusEffect：容器外的
// hook 挂法不触发 focus（与真实容器外行为一致），挂载拉取由 scope 的 mount
// effect 承担。
jest.mock('@react-navigation/native', () => ({
    useFocusEffect: () => undefined,
}));

jest.mock('@/lib/logic/chat/chat-agent-meta', () => {
    const legacy = {
    loadChatAgentMeta: jest.fn(async () => ({
        source: 'session',
        agentId: 'a1',
        agentName: 'Agent',
        modelLabel: 'Model',
        tokenLabel: '',
        hasDedicatedModel: false,
        modelSource: 'session',
    })),
};
    return {...legacy, ChatAgentMeta: {load: legacy.loadChatAgentMeta}};
});

// hook 已切登记表取件（spec §10.4）：Services.get 接 fake-services 槽，
// chatPromptTokens / promptUpgrade 两槽承接树内取用（卸载 cleanup 会取 promptUpgrade）。
jest.mock('@/lib/service/registry', () => ({
    Services: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

import {fakeServices} from '../test-utils/fake-services';
fakeServices('chatPromptTokens', {loadResilient: jest.fn(async () => ''), isAgentRunInFlight: jest.fn(() => false)});
fakeServices('promptUpgrade', {cancelDelay: jest.fn(), cancel: jest.fn()});
fakeServices('chatProjects', {
    list: jest.fn(async () => [{id: 'p1', name: 'P1'}]),
    get: jest.fn(async () => ({ok: true as const, value: {id: 'p1', name: 'P1'}})),
    create: jest.fn(async () => ({ok: true as const, value: {id: 'p-new', name: 'N'}})),
    rename: jest.fn(async () => ({ok: true as const, value: {id: 'p1', name: 'N'}})),
    copy: jest.fn(async () => ({ok: true as const, value: {id: 'p-copy', name: 'N'}})),
    deleteMany: jest.fn(async () => ({kind: 'deleted'} as const)),
});
fakeServices('chatSessions', {
    list: jest.fn(async () => ({ok: true as const, value: []})),
    activity: jest.fn(() => ({activeIds: new Set<string>(), interruptedIds: new Set<string>(), subscribe: () => () => undefined})),
    create: jest.fn(async () => ({ok: true as const, value: {id: 's-new', title: 'T'}})),
    rename: jest.fn(async () => ({ok: true as const, value: undefined})),
    copy: jest.fn(async () => ({ok: true as const, value: {id: 's-copy', title: 'T'}})),
    stop: jest.fn(() => true),
    remove: jest.fn(async () => ({ok: true as const, value: undefined})),
});
// files 槽（files 行）：挂载期只建句柄不调方法（list/read 在使用时才走），给空壳工厂桩。
fakeServices('files', {sessionVfs: jest.fn(() => ({})), openWorkplace: jest.fn(() => ({}))});
const mockRuntime: any = {
    projects: {
        list: jest.fn(async () => [{id: 'p1', name: 'P1'}]),
        get: jest.fn(async () => ({id: 'p1', name: 'P1'})),
        delete: jest.fn(),
    },
    // Result 形状（与 scope 消费契约对齐）：useSessionList.reload 读 listed.ok。
    sessions: {
        listByProject: jest.fn(async () => ({ok: true, value: []})),
        delete: jest.fn(),
    },
    state: {getCurrentModelId: jest.fn(async () => 'openai/gpt-4o-mini')},
    vfs: jest.fn(() => ({})),
    workplace: Object.assign(jest.fn(() => ({})), {forProject: () => ({}), forSession: () => ({})}),
    sessionStreamUnitManager: {
        activeSessionIds: jest.fn((): string[] => []),
        interruptedSessionIds: jest.fn(() => new Set<string>()),
        subscribe: jest.fn(() => () => undefined),
        stop: jest.fn(() => true),
        forgetSession: jest.fn(),
    },
};

describe('openFileEditor 保存回调接线（N-P1-03）', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        // 片5：hook 的 runtime/sessions 形参退役，改经 RuntimeHolder 注入。
        RuntimeHolder.set(mockRuntime as Parameters<typeof RuntimeHolder.set>[0]);
        fileEditorOnSessionVfsSavedSlot.take();
    });

    it('T-FEPar-4 session scope：navigate 被调用前回调已写入', async () => {
        let cbAtNavigateTime: unknown = 'navigate-not-called';
        const navigation = {
            navigate: jest.fn(() => {
                cbAtNavigateTime = fileEditorOnSessionVfsSavedSlot.take();
            }),
        } as never;

        let api: ReturnType<typeof useChatTabScope> | undefined;
        function Harness() {
            api = useChatTabScope({
                appUi: undefined,
                projectId: 'p1',
                sessionId: 's1',
                setCurrentProject: jest.fn(async () => undefined),
                setCurrentSession: jest.fn(async () => undefined),
                refreshScope: jest.fn(async () => undefined),
                showToast: jest.fn(),
                navigation,
            });
            return null;
        }
        await act(async () => {
            TestRenderer.create(React.createElement(Harness));
        });

        await act(async () => {
            api!.openFileEditor('/projects/p1/sessions/s1/a.md', 'session');
        });

        expect(navigation.navigate).toHaveBeenCalledWith('FileEditor', {
            path: '/projects/p1/sessions/s1/a.md',
            sessionId: 's1',
        });
        expect(typeof cbAtNavigateTime).toBe('function');
    });

    it('T-FEPar-4 project scope：不需要保存回调（只覆盖 session 域刷新）', async () => {
        const navigation = {navigate: jest.fn()} as never;
        let api: ReturnType<typeof useChatTabScope> | undefined;
        function Harness() {
            api = useChatTabScope({
                appUi: undefined,
                projectId: 'p1',
                sessionId: 's1',
                setCurrentProject: jest.fn(async () => undefined),
                setCurrentSession: jest.fn(async () => undefined),
                refreshScope: jest.fn(async () => undefined),
                showToast: jest.fn(),
                navigation,
            });
            return null;
        }
        await act(async () => {
            TestRenderer.create(React.createElement(Harness));
        });

        await act(async () => {
            api!.openFileEditor('/projects/p1/workplace/a.md', 'project');
        });

        expect(navigation.navigate).toHaveBeenCalledWith('FileEditor', {
            path: '/projects/p1/workplace/a.md',
        });
        // project 域不写回调：避免上一次 session 打开的回调被误消费
        expect(fileEditorOnSessionVfsSavedSlot.take()).toBeNull();
    });
});
