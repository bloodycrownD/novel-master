/**
 * fix-b2-b4：批量删除中途失败的部分成功语义。
 * - deleteSelectedSessions：全部成功 / 第二个 session delete reject。
 * 项目删除的用例已随软删除流程迁到 use-chat-tab-scope-projects.test.ts。
 * 只 mock runtime 与 meta/token 服务；被测 hook、toast-message、
 * session view cache 均用真实实现。
 */
import {beforeEach, describe, expect, it, jest} from '@jest/globals';
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {useChatTabScope} from '../src/screens/tabs/chat-tab/useChatTabScope';
import {SessionViewCache} from '../src/services/chat-session-view-cache';
import {ChatTranscriptScrollCache} from '../src/services/chat-transcript-scroll-cache';

jest.mock('../src/services/chat-agent-meta', () => {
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

jest.mock('../src/services/chat-prompt-tokens.service', () => ({
    ChatPromptTokenLabel: {loadResilient: jest.fn(async () => '')},
    // cr2-E-2 新导出（手写 mock 需随导出面同步，缺它会炸 meta 加载链）。
    PreciseUpgrade: {cancelDelay: jest.fn(), cancel: jest.fn()},
}));

const deletedSessionIds: string[] = [];

const mockRuntime: any = {
    projects: {
        list: jest.fn(async () => [{id: 'p1', name: 'P1'}]),
        get: jest.fn(async () => ({ok: true, value: {id: 'p1', name: 'P1'}})),
    },
    sessions: {
        listByProject: jest.fn(async () => ({
            ok: true,
            value: [
                {id: 's1', title: 'S1', updatedAtMs: 1},
                {id: 's2', title: 'S2', updatedAtMs: 2},
                {id: 's3', title: 'S3', updatedAtMs: 3},
            ],
        })),
        delete: jest.fn(async (id: string) => {
            deletedSessionIds.push(id);
            return {ok: true, value: undefined};
        }),
    },
    state: {
        getCurrentModelId: jest.fn(async () => 'openai/gpt-4o-mini'),
    },
    // 批量/单删路径每删一个会话就调 manager.forgetSession（部分成功语义：
    // 中途失败时已删的照常遗忘）——缺这个成员会让首轮 delete 后就抛
    // TypeError 进 catch，测试只看到「删了 1 个」的假象（v1.5.37 发版轮补）。
    sessionStreamUnitManager: {
        forgetSession: jest.fn(),
    },
    sessionVfs: jest.fn(() => ({})),
    workplace: jest.fn(() => ({})),
    projectVfs: jest.fn(() => ({})),
};

const mockShowToast = jest.fn();
const mockRefreshScope = jest.fn(async () => undefined);
const mockExitSessionBatch = jest.fn();

function mountScope() {
    let api: ReturnType<typeof useChatTabScope> | undefined;
    function Harness() {
        api = useChatTabScope({
            runtime: mockRuntime,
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
    act(() => {
        TestRenderer.create(React.createElement(Harness));
    });
    return api!;
}

describe('useChatTabScope 批量删除中途失败', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        deletedSessionIds.length = 0;
        SessionViewCache.clearAll();
        ChatTranscriptScrollCache.clearAll();
        mockRuntime.sessions.delete.mockImplementation(async (id: string) => {
            deletedSessionIds.push(id);
            return {ok: true, value: undefined};
        });
    });

    describe('deleteSelectedSessions', () => {
        it('全部成功：逐个 delete、退出批选、刷新执行', async () => {
            const s1Key = SessionViewCache.key('p1', 's1');
            SessionViewCache.set(s1Key, {messages: [], hasMoreMessages: false});
            const api = mountScope();
            const listCallsBefore = mockRuntime.projects.list.mock.calls.length;

            await act(async () => {
                await api.deleteSelectedSessions(new Set(['s1', 's2', 's3']), mockExitSessionBatch);
            });

            expect(mockRuntime.sessions.delete.mock.calls).toEqual([['s1'], ['s2'], ['s3']]);
            expect(mockExitSessionBatch).toHaveBeenCalledTimes(1);
            expect(mockRefreshScope).toHaveBeenCalledTimes(1);
            expect(mockRuntime.projects.list.mock.calls.length).toBeGreaterThan(listCallsBefore);
            // 已删会话的视图缓存被清掉，刷新后不会复用旧消息尾。
            expect(SessionViewCache.get(s1Key)).toBeUndefined();
            expect(mockShowToast).not.toHaveBeenCalled();
        });

        it('第二个 delete reject：toast 提示、批选仍退出、第一个已删不复活', async () => {
            mockRuntime.sessions.delete.mockImplementation(async (id: string) => {
                if (id === 's2') {
                    return {ok: false as const, error: new Error('db locked')};
                }
                deletedSessionIds.push(id);
                return {ok: true, value: undefined};
            });
            const api = mountScope();

            await act(async () => {
                await api.deleteSelectedSessions(new Set(['s1', 's2', 's3']), mockExitSessionBatch);
            });

            // 中途停止：只尝试了 s1、s2，s3 未动；s1 的删除效果保留（无回滚路径）。
            expect(mockRuntime.sessions.delete.mock.calls).toEqual([['s1'], ['s2']]);
            expect(deletedSessionIds).toEqual(['s1']);
            expect(mockShowToast).toHaveBeenCalledTimes(1);
            // 真实 ToastMessage.toast('删除失败', error) 产出「删除失败：db locked」。
            expect(mockShowToast).toHaveBeenCalledWith(expect.stringContaining('删除失败'));
            expect(mockExitSessionBatch).toHaveBeenCalledTimes(1);
            expect(mockRefreshScope).toHaveBeenCalledTimes(1);
        });
    });
});
