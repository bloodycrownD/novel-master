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

// hook 已切登记表取件（spec §10.4）：Container.get 接 fake-services 槽，
// sessionService / projectService / chatSessionsApi / chatPromptTokens / promptUpgrade / vfsService 承接树内取用。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

import {fakeServices} from '../test-utils/fake-services';
fakeServices('chatPromptTokens', {loadResilient: jest.fn(async () => ({ok: true as const, value: ''})), isAgentRunInFlight: jest.fn(() => false)});
fakeServices('promptUpgrade', {cancelDelay: jest.fn(), cancel: jest.fn()});
fakeServices('sessionService', {
    listByProject: jest.fn(async () => ({ok: true as const, value: []})),
    activity: jest.fn(() => ({activeIds: new Set<string>(), interruptedIds: new Set<string>(), subscribe: () => () => undefined})),
    subscribeChanges: jest.fn(() => () => undefined),
    create: jest.fn(async () => ({ok: true as const, value: {id: 's-new', title: 'T'}})),
    rename: jest.fn(async () => ({ok: true as const, value: undefined})),
    copy: jest.fn(async () => ({ok: true as const, value: {id: 's-copy', title: 'T'}})),
    stop: jest.fn(() => ({ok: true as const, value: undefined})),
    delete: jest.fn(async () => ({ok: true as const, value: undefined})),
});
fakeServices('projectService', {
    list: jest.fn(async () => ({ok: true as const, value: [{id: 'p1', name: 'P1'}]})),
    getById: jest.fn(async () => ({ok: true as const, value: {id: 'p1', name: 'P1'}})),
    create: jest.fn(async () => ({ok: true as const, value: {id: 'p-new', name: 'N'}})),
    rename: jest.fn(async () => ({ok: true as const, value: {id: 'p1', name: 'N'}})),
    copy: jest.fn(async () => ({ok: true as const, value: {id: 'p-copy', name: 'N'}})),
    deleteByIds: jest.fn(async () => ({ok: true as const, value: undefined})),
    subscribeChanges: jest.fn(() => () => undefined),
});
fakeServices('chatSessionsApi', {
    loadAgentMeta: jest.fn(async () => ({ok: true as const, value: {source: 'session', agentId: 'a1', agentName: 'Agent', modelLabel: 'Model', tokenLabel: '', hasDedicatedModel: false, modelSource: 'session'}})),
    getCurrentModelId: jest.fn(async () => ({ok: false as const, error: new Error('本用例不验模型可用性')})),
    resolveModelDisplayLabel: jest.fn(async () => ({label: '', exists: false})),
});
// vfsService 槽：渲染期取件挂在返回值上；本用例只验证 openFileEditor 保存回调接线，不触 VFS 行为。
fakeServices('vfsService', {});
// eventService 槽（useSessionList 取件）：挂载链经 subscribeSessionChanges / subscribeProjectChanges
// 订阅变化驱动清单重拉。本用例不驱变化通知，给退订即弃的空订阅桩。
fakeServices('eventService', {
    subscribeProjectChanges: jest.fn(() => () => undefined),
    subscribeSessionChanges: jest.fn(() => () => undefined),
    subscribeTransfers: jest.fn(() => () => undefined),
});

describe('openFileEditor 保存回调接线（N-P1-03）', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        fileEditorOnSessionVfsSavedSlot.take();
    });

    it('T-FEPar-4 session scope：navigate 被调用前回调已写入', async () => {
        let cbAtNavigateTime: unknown = 'navigate-not-called';
        const navigate = jest.fn(() => {
            cbAtNavigateTime = fileEditorOnSessionVfsSavedSlot.take();
        });
        const navigation = {navigate} as unknown as Parameters<typeof useChatTabScope>[0]['navigation'];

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

        expect(navigate).toHaveBeenCalledWith('FileEditor', {
            path: '/projects/p1/sessions/s1/a.md',
            sessionId: 's1',
        });
        expect(typeof cbAtNavigateTime).toBe('function');
    });

    it('T-FEPar-4 project scope：不需要保存回调（只覆盖 session 域刷新）', async () => {
        const navigate = jest.fn();
        const navigation = {navigate} as unknown as Parameters<typeof useChatTabScope>[0]['navigation'];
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

        expect(navigate).toHaveBeenCalledWith('FileEditor', {
            path: '/projects/p1/workplace/a.md',
        });
        // project 域不写回调：避免上一次 session 打开的回调被误消费
        expect(fileEditorOnSessionVfsSavedSlot.take()).toBeNull();
    });
});
