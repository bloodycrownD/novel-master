/**
 * T-SF1：Mobile runSetFloor 编排链（setMessageFloorAtMessage → reload → bump；
 * rule_snapshot+file_cache 由 Core clearDomain，UI 不再调 capture）。
 */
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {type ChatMessageData} from '@novel-master/core/model/chat';

import {useChatTabMessageActions} from '@/lib/hooks/chat/useChatTabMessageActions';
import {RuntimeHolder} from '@/lib/service/runtime-holder';

const mockSetMessageFloorAtMessage = jest.fn();
const mockReloadMessages = jest.fn();
const mockBumpWorktreeUiToken = jest.fn();
const mockRefreshChatTokenLabel = jest.fn();
const mockShowToast = jest.fn();

jest.mock('@react-native-clipboard/clipboard', () => ({
    __esModule: true,
    default: {setString: jest.fn()},
}));

jest.mock('@/lib/service/projects/impl/project-composer-status.service', () => {
    const legacy = {
    refreshComposerStatusAfterFloorOrCompaction: jest.fn(async () => undefined),
    refreshComposerStatusAfterSessionKkvCleared: jest.fn(async () => undefined),
};
    return {...legacy, ProjectComposerStatusService: {refreshAfterFloorOrCompaction: legacy.refreshComposerStatusAfterFloorOrCompaction, refreshAfterSessionKkvCleared: legacy.refreshComposerStatusAfterSessionKkvCleared}};
});

jest.mock('@/lib/service/chat/impl/message-rollback.service', () => {
    const legacy = {
    rollbackToMessage: jest.fn(),
};
    return {...legacy, MessageRollbackService: {rollback: legacy.rollbackToMessage}};
});

// 确认弹窗桥替身：自动按「置位」（确认位）收场，对齐旧 Alert mock 自动点按钮的打法。
const mockAppConfirm = jest.fn();
jest.mock('@/lib/app-confirm', () => ({
    AppConfirm: {confirm: (...args: unknown[]) => mockAppConfirm(...args)},
}));

const mockRuntime = {
    messageTranscriptEffects: {
        setMessageFloorAtMessage: mockSetMessageFloorAtMessage,
    },
};

function mountActions() {
    // 片5：hook 的 runtime 形参退役，改经 RuntimeHolder 注入。
    RuntimeHolder.set(mockRuntime as Parameters<typeof RuntimeHolder.set>[0]);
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
            reloadLists: jest.fn(),
            setCurrentSession: jest.fn(),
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
