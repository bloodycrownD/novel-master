/**
 * T-SF1：Mobile runSetFloor 编排链（setMessageFloorAtMessage → reload → bump；
 * rule_snapshot+file_cache 由 Core clearDomain，UI 不再调 capture）。
 */
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import { type ChatMessageData } from '@novel-master/core/model/message';
import {type Result, type AppError} from '@novel-master/core/common';

import {useChatTabMessageActions} from '@/lib/hooks/chat/useChatTabMessageActions';

const mockSetMessageFloorAtMessage = jest.fn<(...args: unknown[]) => Promise<{ok: boolean; value?: {hiddenCount: number; shownCount: number}; error?: unknown}>>();
const mockReloadMessages = jest.fn<(force?: boolean) => Promise<unknown>>();
const mockBumpWorktreeUiToken = jest.fn();
const mockRefreshChatTokenLabel = jest.fn<() => Promise<void>>();
const mockShowToast = jest.fn();

jest.mock('@react-native-clipboard/clipboard', () => ({
    __esModule: true,
    default: {setString: jest.fn()},
}));

// useChatTabMessageActions 已切 registry 取件（Container.get('messageTranscriptEffects') 与
// Container.get('projectComposerStatus')）：测试按槽供替身（spec §10.1）；本套件只钉置位编排链，
// 投影刷新给静默桩即可。旧 RuntimeHolder.set 注入与 message-rollback impl mock 已随迁移删除
// （hook 全树不再经 runtime-holder 取件，message-rollback 只经登记表行互引）。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));
require('../test-utils/fake-services').fakeServices('messageTranscriptEffects', {setMessageFloorAtMessage: mockSetMessageFloorAtMessage});
require('../test-utils/fake-services').fakeServices('projectComposerStatus', {
    refreshAfterFloorOrCompaction: jest.fn(async () => undefined),
    refreshAfterSessionKkvCleared: jest.fn(async () => undefined),
});

// 确认弹窗桥替身：自动按「置位」（确认位）收场，对齐旧 Alert mock 自动点按钮的打法。
const mockAppConfirm = jest.fn<(...args: unknown[]) => Promise<'confirm' | 'middle' | 'cancel' | null>>();
jest.mock('@/lib/app-confirm', () => ({
    AppConfirm: {confirm: (...args: unknown[]) => mockAppConfirm(...args)},
}));

function mountActions() {
    let api: ReturnType<typeof useChatTabMessageActions> | undefined;
    function Harness() {
        api = useChatTabMessageActions({
            projectId: 'p1',
            sessionId: 's1',
            chatMessages: [],
            reloadMessages: mockReloadMessages,
            setDraftRestoreToken: jest.fn(),
            agentRunning: false,
            resetStreamingDisplay: jest.fn(),
            showToast: mockShowToast,
            refreshChatTokenLabel: mockRefreshChatTokenLabel,
            bumpWorktreeUiToken: mockBumpWorktreeUiToken,
            reloadLists: jest.fn<() => Promise<Result<void, AppError>>>(),
            setCurrentSession: jest.fn<(sessionId: string) => Promise<void>>(),
            setChatSubview: jest.fn(),
            setConversationPanel: jest.fn(),
            setMessageEditPrompt: jest.fn(),
        });
        return null;
    }
    act(() => {
        TestRenderer.create(React.createElement(Harness));
    });
    return api!;
}

const sampleMessage = (): ChatMessageData => ({
    id: 'm1',
    sessionId: 's1',
    seq: 2,
    role: 'user',
    content: {blocks: [{type: 'text', text: 'hi'}]},
    provider: null,
    raw: null,
    createdAtMs: 1,
    hidden: false,
});

describe('useChatTabMessageActions set-floor', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockAppConfirm.mockResolvedValue('confirm');
        // 错误通道迁移二期后走 Result（hook 侧 `!ok` 即 throw）。
        mockSetMessageFloorAtMessage.mockResolvedValue({
            ok: true,
            value: {hiddenCount: 1, shownCount: 1},
        });
        mockReloadMessages.mockResolvedValue(undefined);
        mockRefreshChatTokenLabel.mockResolvedValue(undefined);
    });

    it('T-SF1: runSetFloor 链 setMessageFloor → reload → bump（kkv 由 Core clearDomain）', async () => {
        const api = mountActions();

        await act(async () => {
            api.handleMessageMenuAction(sampleMessage(), 'set-floor');
            await Promise.resolve();
            await Promise.resolve();
        });

        expect(mockSetMessageFloorAtMessage).toHaveBeenCalledWith('p1', 's1', 'm1');
        expect(mockReloadMessages).toHaveBeenCalledWith(true);
        expect(mockBumpWorktreeUiToken).toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenCalledWith('已置位', {kind: 'success'});

        const order = [
            mockSetMessageFloorAtMessage.mock.invocationCallOrder[0],
            mockReloadMessages.mock.invocationCallOrder[0],
            mockBumpWorktreeUiToken.mock.invocationCallOrder[0],
        ];
        expect(order[0]).toBeLessThan(order[1]!);
        expect(order[1]).toBeLessThan(order[2]!);
    });
});
