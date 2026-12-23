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

const mockRollbackWithDraft = jest.fn<(...args: unknown[]) => Promise<{ok: boolean; value?: unknown}>>();
const mockReloadMessages = jest.fn<(force?: boolean) => Promise<unknown>>();
const mockSetDraftRestoreToken = jest.fn<(updater: number | ((t: number) => number)) => void>();
const mockShowToast = jest.fn();
const mockRefreshChatTokenLabel = jest.fn<() => Promise<void>>();

jest.mock('@react-native-clipboard/clipboard', () => ({
    __esModule: true,
    default: {setString: jest.fn()},
}));

// 回滚链经登记表现取（R20 后 Container.get('sessions').rollbackWithDraft + 'chat' 行 +
// 'messageRollback'/'projectComposerStatus'/'chatSessionsApi'）：测试 mock 登记表按槽给
// 替身（spec §10.1），读未填槽即抛；sessions 槽直连上面的 mockRollbackWithDraft，
// 断言不变；chat 槽给真装配（判定/文案/编辑规则逐字转调核心单例）；失败分流三查询
// 给「非 backfill / 非降级」假件，失败沿 toast 出口（与既有用例场景一致）。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

fakeServices('messageRollback', {
    isRevisionBackfillRequired: () => false,
    readRevisionBackfillMissingPaths: () => [],
    isVfsDegradable: () => false,
});
// 回滚事务通道（R20 两端一份后收 sessionFs 行）：hook 经 Container.get('sessionFs')
// .rollbackWithDraft 触达核心回滚——断言面保持打在 mockRollbackWithDraft 上。
fakeServices('sessionFs', {rollbackWithDraft: mockRollbackWithDraft});
// 对象装配改道（服务/仓储改类内取值属性后零参构造，依赖调用时经登记表现取）：
// chat 槽给真服务、chatRepository 槽给真仓储（核心四常驻行经 CoreServices 现取，零装配）。
fakeServices('chatRepository', new (require('@/lib/repository/chat/impl/chat.repository').ChatRepository)());
fakeServices('chat', new (require('@/lib/service/chat/impl/chat.service').DefaultChatService)());
fakeServices('projectComposerStatus', {
    forSession: async () => [],
    refreshAfterSessionKkvCleared: async () => undefined,
});
fakeServices('chatSessionsApi', {writeComposerState: () => undefined});
// applyComposerRestore 的状态条合并（Bug3：批注消息也走反投影）经 annotateDraft 槽，
// 给核心登记表 annotateDraft 常驻行实例（生产 annotateDraftRepository 行同源，union 形状
// 兼容 chip store 口径；原核心包出口单例随「两端不引核心包实例」退役）。
fakeServices('annotateDraft', require('@novel-master/core/registry').CoreServices.get('annotateDraftService'));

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
        content: {blocks: [{type: 'text', text}]},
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
        mockRollbackWithDraft.mockResolvedValue({ok: true, value: undefined});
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
        expect(mockRollbackWithDraft).toHaveBeenCalled();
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
