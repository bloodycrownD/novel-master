/**
 * T-MB4：Mobile 回滚链（批注并入整份草稿持久化后）——回滚事务、文件缓存清理与
 * 按消息角色的整份草稿重置（undo_send 恢复批注 / rewind 清空）都在核心
 * SessionRollbackManager 完成；端上 hook 只留 undo_send 的正文回填
 * （saveComposerDraft 保留 annotates）与失败 toast。
 * 旧「rollbackWithDraft 调用契约」与「批注恢复过滤」断言随功能上收核心（T-CD4/T-CD5）。
 */
import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import { type ChatMessageData } from '@novel-master/core/model/message';
import {Result, AppError} from '@novel-master/core/common';
import {CoreServices} from '@novel-master/core/registry';
import {createMemoryComposerDraftService} from '../test-utils/memory-composer-draft';

const mockRollbackTo = jest.fn<(messageId: string) => Promise<Result<void, AppError>>>();
const mockReloadMessages = jest.fn<(force?: boolean) => Promise<unknown>>();
const mockSetDraftRestoreToken = jest.fn<(updater: number | ((t: number) => number)) => void>();
const mockShowToast = jest.fn();
const mockResetStreamingDisplay = jest.fn();
const mockRefreshChatTokenLabel = jest.fn<() => Promise<void>>();

jest.mock('@react-native-clipboard/clipboard', () => ({
    __esModule: true,
    default: {setString: jest.fn()},
}));

// 回滚链已切登记表取件（spec §10.1）：Container.get 接 fake-services 槽，读未填槽即抛。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

import {useChatTabMessageActions} from '@/lib/hooks/chat/useChatTabMessageActions';
import {fakeServices} from '../test-utils/fake-services';
import {SessionsApi} from '@/lib/service/chat/impl/sessions-api.service';
import {ChatRepository} from '@/lib/repository/chat/impl/chat.repository';
import {DefaultChatService} from '@/lib/service/chat/impl/chat.service';

// 核心草稿真源替身（内存）：saveComposerDraft 走真 SessionsApi 落进这张表，
// save 保留 annotates、不带 tokenRanges 字段（D1 语义与核心一致）。
const composerDraftCoreService = createMemoryComposerDraftService();

fakeServices('chatRepository', new ChatRepository());
fakeServices('chat', new DefaultChatService());
const mockTruncateFrom = jest.fn();
const mockIsVfsDegradable = jest.fn();
fakeServices('sessionFs', {rollbackTo: mockRollbackTo, truncateFrom: mockTruncateFrom, isVfsDegradable: mockIsVfsDegradable});
fakeServices('chatSessionsApi', new SessionsApi());

// 确认弹窗桥替身：自动按「回滚」（确认位）收场，对齐旧 Alert mock 自动点按钮的打法。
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

function assistantMessage(): ChatMessageData {
    return {
        id: 'm-asst',
        sessionId: 's1',
        seq: 3,
        role: 'assistant',
        content: [{type: 'text', text: 'reply'}],
        provider: null,
        raw: null,
        createdAtMs: 2,
        hidden: false,
    };
}

function mountActions(chatMessages: ChatMessageData[]) {
    let api: ReturnType<typeof useChatTabMessageActions> | undefined;
    function Harness() {
        api = useChatTabMessageActions({
            projectId: 'p1',
            sessionId: 's1',
            chatMessages,
            reloadMessages: mockReloadMessages,
            setDraftRestoreToken: mockSetDraftRestoreToken,
            agentRunning: false,
            resetStreamingDisplay: mockResetStreamingDisplay,
            showToast: mockShowToast,
            refreshChatTokenLabel: mockRefreshChatTokenLabel,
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

/** 回滚链的异步尾巴（reload / save / toast）排空：两个宏任务边界让全部微任务落定。 */
async function flushRollbackChain(): Promise<void> {
    await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 0));
        await new Promise(resolve => setTimeout(resolve, 0));
    });
}

describe('useChatTabMessageActions rollback', () => {
beforeEach(() => {
    jest.clearAllMocks();
    // 核心草稿真源换内存替身（chatParts / chatAttachmentScan 等粘性行不受 install 影响）。
    CoreServices.install({composerDraftService: composerDraftCoreService});
    composerDraftCoreService.drafts.clear();
        mockAppConfirm.mockResolvedValue('confirm');
        mockRollbackTo.mockResolvedValue(Result.ok(undefined));
        mockTruncateFrom.mockResolvedValue(Result.ok(undefined));
        mockIsVfsDegradable.mockReturnValue(false);
        mockReloadMessages.mockResolvedValue([]);
        mockSetDraftRestoreToken.mockImplementation((updater: number | ((t: number) => number)) => {
            if (typeof updater === 'function') {
                updater(0);
            }
        });
    });

    afterEach(() => {
        composerDraftCoreService.drafts.clear();
    });

    it('T-M1: plain user 确认文案含「及之后」', async () => {
        const api = mountActions([plainUserMessage('hello')]);

        await act(async () => {
            api.handleMessageMenuAction(plainUserMessage('hello'), 'rollback');
            await Promise.resolve();
            await Promise.resolve();
        });

        expect(mockAppConfirm).toHaveBeenCalledWith(
            expect.objectContaining({
                title: '回滚到此消息',
                message: expect.stringMatching(/及之后/),
            }),
        );
    });

    it('T-M2/T-TX2: undo_send 成功 → rollbackTo + 正文回填整份草稿（无 attach、保留批注）', async () => {
        // 预置未发送批注：核心 resetAfterRollback 恢复的批注与端上回填正文并存，
        // mock 的 rollbackTo 不代跑核心，这里直接预置并断言端上不弄丢它。
        composerDraftCoreService.drafts.set('s1', {text: '', attachments: [], annotates: [{id: 'unsent-keep', path: '/keep.md', originalText: '未发送原文', userAnnotation: '未发送说明'}]});
        const anchorText = '请看 @/a.md';
        const anchor = plainUserMessage(anchorText);
        const api = mountActions([anchor]);

        await act(async () => {
            api.handleMessageMenuAction(anchor, 'rollback');
        });
        await flushRollbackChain();

        expect(mockRollbackTo).toHaveBeenCalledWith('m-user');
        const stored = composerDraftCoreService.drafts.get('s1');
        expect(stored?.text).toBe(anchorText);
        // 端上回填不带 attach（attachments: []），未发送批注原样保留。
        expect(stored?.attachments).toEqual([]);
        expect(stored?.annotates.some(d => d.id === 'unsent-keep')).toBe(true);
        expect(mockSetDraftRestoreToken).toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenCalledWith('回滚成功', {kind: 'success'});
    });

    it('T-CA8: undo_send 回填不带 tokenRanges（undefined 而非 []），允许下次水化兜底一次', async () => {
        const anchor = plainUserMessage('继续写 $技能');
        const api = mountActions([anchor]);

        await act(async () => {
            api.handleMessageMenuAction(anchor, 'rollback');
        });
        await flushRollbackChain();

        const stored = composerDraftCoreService.drafts.get('s1');
        expect(stored?.text).toBe('继续写 $技能');
        // 落库对象无自有键（不是 tokenRanges: undefined / []）。
        expect(Object.prototype.hasOwnProperty.call(stored, 'tokenRanges')).toBe(false);
    });

    it('T-S5: undo_send 成功后 refreshChatTokenLabel 被调用', async () => {
        const anchor = plainUserMessage('hello');
        const api = mountActions([anchor]);

        await act(async () => {
            api.handleMessageMenuAction(anchor, 'rollback');
        });
        await flushRollbackChain();

        expect(mockRollbackTo).toHaveBeenCalled();
        expect(mockRefreshChatTokenLabel).toHaveBeenCalled();
    });

    it('T-MB4 失败分支: rollbackTo 失败 → toast、不回填正文、不 bump 令牌', async () => {
        mockRollbackTo.mockResolvedValue(Result.err(new AppError('SESSION_FS_ROLLBACK_MESSAGE_NOT_FOUND', {detail: 'x'})));
        const anchor = plainUserMessage('hello');
        const api = mountActions([anchor]);

        await act(async () => {
            api.handleMessageMenuAction(anchor, 'rollback');
        });
        await flushRollbackChain();

        expect(mockRollbackTo).toHaveBeenCalledWith('m-user');
        expect(mockShowToast).toHaveBeenCalledWith(expect.stringContaining('回滚失败'), expect.objectContaining({kind: 'error'}));
        expect(composerDraftCoreService.drafts.has('s1')).toBe(false);
        expect(mockSetDraftRestoreToken).not.toHaveBeenCalled();
        expect(mockRefreshChatTokenLabel).not.toHaveBeenCalled();
    });

    it('T-TX2: 编辑打开弹窗不污染 Composer draft', async () => {
        composerDraftCoreService.drafts.set('s1', {text: 'keep-me', attachments: [], annotates: []});
        const editText = '请看 @/a.md';
        const target = plainUserMessage(editText);
        const setMessageEditPrompt = jest.fn();
        let api: ReturnType<typeof useChatTabMessageActions> | undefined;
        function Harness() {
            api = useChatTabMessageActions({
                projectId: 'p1',
                sessionId: 's1',
                chatMessages: [target],
                reloadMessages: mockReloadMessages,
                setDraftRestoreToken: mockSetDraftRestoreToken,
                agentRunning: false,
                resetStreamingDisplay: jest.fn(),
                showToast: mockShowToast,
                refreshChatTokenLabel: mockRefreshChatTokenLabel,
                bumpWorktreeUiToken: jest.fn(),
                reloadLists: jest.fn<() => Promise<Result<void, AppError>>>(),
                setCurrentSession: jest.fn<(sessionId: string) => Promise<void>>(),
                setChatSubview: jest.fn(),
                setConversationPanel: jest.fn(),
                setMessageEditPrompt,
            });
            return null;
        }
        act(() => {
            TestRenderer.create(React.createElement(Harness));
        });

        await act(async () => {
            api!.handleMessageMenuAction(target, 'edit');
        });

        expect(setMessageEditPrompt).toHaveBeenCalledWith({
            messageId: target.id,
            initialText: editText,
        });
        expect(composerDraftCoreService.drafts.get('s1')?.text).toBe('keep-me');
        expect(mockSetDraftRestoreToken).not.toHaveBeenCalled();
    });

    it('T-M3: assistant 回滚（rewind）→ rollbackTo；端上不回填正文', async () => {
        composerDraftCoreService.drafts.set('s1', {text: 'unchanged', attachments: [], annotates: []});
        const api = mountActions([plainUserMessage('u'), assistantMessage()]);

        await act(async () => {
            api.handleMessageMenuAction(assistantMessage(), 'rollback');
        });
        await flushRollbackChain();

        expect(mockRollbackTo).toHaveBeenCalledWith('m-asst');
        // rewind 的草稿清空在核心 resetAfterRollback 完成（mock 不代跑）；端上只断
        // 它自己没写正文：save 未被调用，预置草稿原样。
        expect(composerDraftCoreService.drafts.get('s1')?.text).toBe('unchanged');
        expect(mockSetDraftRestoreToken).not.toHaveBeenCalled();
    });
    it('T-DF1: 工作区恢复失败 → 弹降级确认；用户确认后走 truncateFrom 并提示「对话已截断」', async () => {
        mockIsVfsDegradable.mockReturnValue(true);
        mockRollbackTo.mockResolvedValue(Result.err(new AppError('SESSION_FS_ROLLBACK_VFS_RESTORE_FAILED', {detail: 'x'})));
        const anchor = plainUserMessage('hello');
        const api = mountActions([anchor]);

        await act(async () => {
            api.handleMessageMenuAction(anchor, 'rollback');
        });
        for (let round = 0; round < 4; round++) {
            await flushRollbackChain();
        }

        expect(mockAppConfirm).toHaveBeenCalledTimes(2);
        const degraded = mockAppConfirm.mock.calls[1]![0] as {title: string; confirm: {label: string}};
        expect(degraded.title).toBe('无法恢复工作区');
        expect(degraded.confirm.label).toBe('仅删除后续对话');
        expect(mockTruncateFrom).toHaveBeenCalledWith('m-user');
        expect(mockRollbackTo).toHaveBeenCalledTimes(1);
        expect(mockShowToast).toHaveBeenCalledWith('对话已截断，工作区未恢复', {kind: 'info'});
        expect(mockShowToast).not.toHaveBeenCalledWith(expect.stringContaining('回滚失败'), expect.anything());
    });

    it('T-DF2: 降级确认里点取消 → 不删对话，不弹任何提示', async () => {
        mockIsVfsDegradable.mockReturnValue(true);
        mockRollbackTo.mockResolvedValue(Result.err(new AppError('SESSION_FS_ROLLBACK_VFS_RESTORE_FAILED', {detail: 'x'})));
        mockAppConfirm.mockResolvedValueOnce('confirm').mockResolvedValueOnce('cancel');
        const anchor = plainUserMessage('hello');
        const api = mountActions([anchor]);

        await act(async () => {
            api.handleMessageMenuAction(anchor, 'rollback');
        });
        for (let round = 0; round < 4; round++) {
            await flushRollbackChain();
        }

        expect(mockAppConfirm).toHaveBeenCalledTimes(2);
        expect(mockTruncateFrom).not.toHaveBeenCalled();
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('T-DF3: 其它回滚失败（不可降级）→ 只弹错误提示，不弹降级确认', async () => {
        const anchor = plainUserMessage('hello');
        const api = mountActions([anchor]);
        mockRollbackTo.mockResolvedValue(Result.err(new AppError('SESSION_FS_ROLLBACK_MESSAGE_NOT_FOUND', {detail: 'x'})));

        await act(async () => {
            api.handleMessageMenuAction(anchor, 'rollback');
        });
        for (let round = 0; round < 4; round++) {
            await flushRollbackChain();
        }

        expect(mockAppConfirm).toHaveBeenCalledTimes(1);
        expect(mockIsVfsDegradable).toHaveBeenCalledTimes(1);
        expect(mockTruncateFrom).not.toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenCalledWith(expect.stringContaining('回滚失败'), expect.objectContaining({kind: 'error'}));
    });
});
