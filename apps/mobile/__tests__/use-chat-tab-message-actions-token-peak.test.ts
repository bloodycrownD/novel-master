/**
 * T-R5 hook 半（rollback-large-jank Step 5）：token 刷新错峰。
 *
 * - 回滚链的 token 全量重算等待快照完成信号：notify 之前不发起、
 *   notify 之后发起（快照末片 post 先于 token 重算的次序断言）；
 * - 信号迟到/超时兜底：fake timers 推进超时后刷新最终仍执行（回到
 *   现状时机，不悬挂）；
 * - 缺省不传信号（无 webview / 既有测试场景）：保持现状时机立即刷新。
 *
 * 照 use-chat-tab-message-actions-rollback.test.ts 先例：确认弹窗 mock
 * 自动按「回滚」（确认位）收场，mock rollbackToMessage / reloadMessages 等。
 */
import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import { type ChatMessageData } from '@novel-master/core/model/message';
import {type Result, type AppError} from '@novel-master/core/common';
import {SnapshotCompleteSignal} from '../src/lib/logic/chat/snapshot-complete-signal'
import {useChatTabMessageActions} from '@/lib/hooks/chat/useChatTabMessageActions';
import {fakeServices} from '../test-utils/fake-services';

const mockRollbackTo = jest.fn<(messageId: string) => Promise<{ok: boolean; value?: unknown; error?: unknown}>>();
const mockReloadMessages = jest.fn<(force?: boolean) => Promise<unknown>>();
const mockSetDraftRestoreToken = jest.fn<(updater: number | ((t: number) => number)) => void>();
const mockShowToast = jest.fn();
const mockRefreshChatTokenLabel = jest.fn<() => Promise<void>>();

jest.mock('@react-native-clipboard/clipboard', () => ({
    __esModule: true,
    default: {setString: jest.fn()},
}));

// 回滚链经登记表现取：测试 mock 登记表按槽给替身（spec §10.1），读未填槽即抛；
// chat 槽给真装配（判定/文案/编辑规则逐字转调核心单例）；失败沿 toast 出口。
// 批注并入整份草稿持久化后，回滚事务与按角色的草稿重置都在核心完成，端上只剩
// undo_send 的正文回填（chatSessionsApi.saveComposerDraft，静默桩即可）——
// 旧 rollbackWithDraft / projectComposerStatus / annotateDraft 槽随功能退役。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

// 回滚事务通道（sessionFs 行）：hook 经 Container.get('sessionFs').rollbackTo 触达核心
// SessionRollbackManager——断言面保持打在 mockRollbackTo 上。
fakeServices('sessionFs', {rollbackTo: mockRollbackTo});
// 对象装配改道（服务/仓储改类内取值属性后零参构造，依赖调用时经登记表现取）：
// chat 槽给真服务、chatRepository 槽给真仓储（核心常驻行经 CoreServices 现取，零装配）。
fakeServices('chatRepository', new (require('@/lib/repository/chat/impl/chat.repository').ChatRepository)());
fakeServices('chat', new (require('@/lib/service/chat/impl/chat.service').DefaultChatService)());
fakeServices('chatSessionsApi', {saveComposerDraft: async () => ({ok: true, value: undefined})});

// 确认弹窗桥替身：自动按「回滚」（确认位）收场。
const mockAppConfirm = jest.fn<(...args: unknown[]) => Promise<'confirm' | 'middle' | 'cancel' | null>>();
jest.mock('@/lib/app-confirm', () => ({
    AppConfirm: {confirm: (...args: unknown[]) => mockAppConfirm(...args)},
}));

function plainUserMessage(text: string): ChatMessageData {
    return {
        id: 'm-user',
        sessionId: 's1',
        seq: 2,
        role: 'user',
        content: [{type: 'text', text}],
        provider: null,
        raw: null,
        createdAtMs: 1,
        hidden: false,
    };
}

type MountOptions = {
    snapshotCompleteSignal?: ReturnType<typeof SnapshotCompleteSignal.create>;
};

function mountActions(chatMessages: ChatMessageData[], options?: MountOptions) {
    let api: ReturnType<typeof useChatTabMessageActions> | undefined;
    function Harness() {
        api = useChatTabMessageActions({
            projectId: 'p1',
            sessionId: 's1',
            chatMessages,
            reloadMessages: mockReloadMessages,
            setDraftRestoreToken: mockSetDraftRestoreToken,
            agentRunning: false,
            resetStreamingDisplay: jest.fn(),
            showToast: mockShowToast,
            refreshChatTokenLabel: mockRefreshChatTokenLabel,
            snapshotCompleteSignal: options?.snapshotCompleteSignal,
            bumpWorktreeUiToken: jest.fn(),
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

/** 排空微任务队列（回滚链跑到 consumeNext 挂起点）。 */
async function flushMicrotasks(rounds = 8): Promise<void> {
    for (let i = 0; i < rounds; i++) {
        await Promise.resolve();
    }
}

describe('token 刷新错峰（T-R5 hook 半）', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.useRealTimers();
        mockAppConfirm.mockResolvedValue('confirm');
        mockRollbackTo.mockResolvedValue({ok: true, value: undefined});
        mockReloadMessages.mockResolvedValue([]);
        mockSetDraftRestoreToken.mockImplementation(
            (updater: number | ((t: number) => number)) => {
                if (typeof updater === 'function') {
                    updater(0);
                }
            },
        );
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it('T-R5a: 快照完成信号先于 token 重算——notify 前 refresh 不发起、notify 后发起', async () => {
        const signal = SnapshotCompleteSignal.create();
        const anchor = plainUserMessage('hello');
        const api = mountActions([anchor], {snapshotCompleteSignal: signal});

        await act(async () => {
            api.handleMessageMenuAction(anchor, 'rollback');
            await flushMicrotasks();
        });

        // 回滚/重载/toast 已完成，但 token 重算仍等快照完成信号。
        expect(mockRollbackTo).toHaveBeenCalled();
        expect(mockReloadMessages).toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenCalled();
        expect(mockRefreshChatTokenLabel).not.toHaveBeenCalled();

        // 快照末片 post + deferred 排空 → notify → token 重算发起。
        await act(async () => {
            signal.notify();
            await flushMicrotasks();
        });
        expect(mockRefreshChatTokenLabel).toHaveBeenCalledTimes(1);
    });

    it('T-R5b: 超时兜底——信号迟到时超时后刷新最终仍执行（不悬挂）', async () => {
        jest.useFakeTimers();
        const signal = SnapshotCompleteSignal.create();
        const anchor = plainUserMessage('hello');
        const api = mountActions([anchor], {snapshotCompleteSignal: signal});

        await act(async () => {
            api.handleMessageMenuAction(anchor, 'rollback');
            await flushMicrotasks();
        });
        expect(mockRefreshChatTokenLabel).not.toHaveBeenCalled();

        // 推进超时窗（1500ms 兜底）：刷新最终执行。
        await act(async () => {
            jest.advanceTimersByTime(1500);
            await flushMicrotasks();
        });
        expect(mockRefreshChatTokenLabel).toHaveBeenCalledTimes(1);
    });

    it('T-R5c: 缺省不传信号——保持现状时机立即刷新（既有场景零影响）', async () => {
        const anchor = plainUserMessage('hello');
        const api = mountActions([anchor]);

        await act(async () => {
            api.handleMessageMenuAction(anchor, 'rollback');
            await flushMicrotasks();
        });
        expect(mockRefreshChatTokenLabel).toHaveBeenCalledTimes(1);
    });

    it('T-R5d: 信号早于 consumeNext 到达（notify 先行）——立即放行刷新', async () => {
        const signal = SnapshotCompleteSignal.create();
        const anchor = plainUserMessage('hello');
        const api = mountActions([anchor], {snapshotCompleteSignal: signal});

        // reloadMessages mock 立即 resolve，随后组件快照（mock 外） notify
        // 可能早于 consumeNext——latch 语义下 pending 被记住、立即放行。
        signal.notify();
        await act(async () => {
            api.handleMessageMenuAction(anchor, 'rollback');
            await flushMicrotasks();
        });
        expect(mockRefreshChatTokenLabel).toHaveBeenCalledTimes(1);
    });
});
