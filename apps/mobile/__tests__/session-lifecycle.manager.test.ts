/**
 * T-M1（Step 9）：SessionLifecycleManager.deleteFlow 的忙碌拦截与后台链、
 * evict 的集中清内存（流单元遗忘口、会话视图缓存、输入草稿、保活服务）。
 */
import {beforeEach, describe, expect, it, jest} from '@jest/globals';
import {AppError, ErrorCodes} from '@novel-master/core/errors';

jest.mock('@/lib/manager/agent-finished-notification.manager', () => ({
    AgentFinishedNotification: {
        stopKeepAliveService: jest.fn(async () => undefined),
    },
}));

const {SessionLifecycleManager} = require('@/lib/manager/session-lifecycle.manager');
const {SessionViewCache} = require('@/services/chat-session-view-cache');
const {ChatComposerDraft} = require('@/storage/chat-composer-draft');
const {AgentFinishedNotification} = require('@/lib/manager/agent-finished-notification.manager');

type Repo = {
    markDeleted: jest.Mock;
    purgeDeleted: jest.Mock;
};

function makeRepo(): Repo {
    return {
        markDeleted: jest.fn(async () => ({ok: true, value: undefined})),
        purgeDeleted: jest.fn(async () => ({ok: true, value: 2})),
    };
}

const ids = ['s1', 's2'];

beforeEach(() => {
    jest.clearAllMocks();
    SessionViewCache.clearAll();
});

describe('SessionLifecycleManager.deleteFlow（T-M1）', () => {
    it('activeIds 命中时返回 SESSION_BUSY，不调 markDeleted、不清内存', async () => {
        const repo = makeRepo();
        const evict = jest.fn();
        const result = await SessionLifecycleManager.deleteFlow(repo, evict, ids, new Set(['s2']));

        expect(result.ok).toBe(false);
        const error = (result as {error: AppError}).error;
        expect(error.key).toBe('SESSION_BUSY');
        expect(error.code).toBe(ErrorCodes.SESSION_BUSY.code);
        expect(JSON.stringify(error.details)).toContain('s2');
        expect(repo.markDeleted).not.toHaveBeenCalled();
        expect(evict).not.toHaveBeenCalled();
        expect(repo.purgeDeleted).not.toHaveBeenCalled();
    });

    it('markDeleted 返回忙碌（core 守卫拒绝）时原样透传，后台链不跑', async () => {
        const repo = makeRepo();
        repo.markDeleted.mockImplementation(async () => ({ok: false, error: new AppError('SESSION_BUSY')}));
        const evict = jest.fn();
        const result = await SessionLifecycleManager.deleteFlow(repo, evict, ids, new Set<string>());

        expect(result.ok).toBe(false);
        expect((result as {error: AppError}).error.key).toBe('SESSION_BUSY');
        expect(evict).not.toHaveBeenCalled();
        expect(repo.purgeDeleted).not.toHaveBeenCalled();
    });

    it('成功时 markDeleted 之后同步阶段即结束：evict 每个 id 被调、后台跑 purgeDeleted', async () => {
        const repo = makeRepo();
        const evict = jest.fn();
        const result = await SessionLifecycleManager.deleteFlow(repo, evict, ids, new Set<string>());

        expect(result).toEqual({ok: true, value: undefined});
        expect(repo.markDeleted).toHaveBeenCalledTimes(1);
        expect(repo.markDeleted.mock.calls[0]).toEqual([ids]);
        expect(evict).toHaveBeenCalledTimes(2);
        expect(evict).toHaveBeenNthCalledWith(1, 's1');
        expect(evict).toHaveBeenNthCalledWith(2, 's2');
        expect(repo.purgeDeleted).toHaveBeenCalledTimes(1);
    });

    it('后台 purgeDeleted 失败不冒泡，deleteFlow 仍返回成功', async () => {
        const repo = makeRepo();
        repo.purgeDeleted.mockImplementation(async () => ({ok: false, error: new Error('db locked')}));
        const result = await SessionLifecycleManager.deleteFlow(repo, jest.fn(), ids, new Set<string>());
        expect(result.ok).toBe(true);
    });

    it('后台链抛错（evict 注入口异常）不冒泡，后台 purge 不再跑', async () => {
        const repo = makeRepo();
        const evict = jest.fn(() => {
            throw new Error('boom');
        });
        const result = await SessionLifecycleManager.deleteFlow(repo, evict, ids, new Set<string>());
        expect(result.ok).toBe(true);
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(repo.purgeDeleted).not.toHaveBeenCalled();
    });
});

describe('SessionLifecycleManager.evict（T-M1）', () => {
    it('依次清流单元、会话视图缓存、输入草稿（内存 + 持久层）、保活服务', async () => {
        const forgetSession = jest.fn();
        const sessions = {
            getComposerDraftJson: jest.fn(async () => ({ok: true as const, value: null})),
            setComposerDraftJson: jest.fn(async () => ({ok: true as const, value: true})),
        };
        const projectId = 'p1';
        const sessionId = 's1';
        SessionViewCache.set(SessionViewCache.key(projectId, sessionId), {messages: [], hasMoreMessages: false});
        ChatComposerDraft.writeState(sessionId, ChatComposerDraft.buildDraft('草稿', [], undefined));

        SessionLifecycleManager.evict(sessionId, {projectId, forgetSession, sessions});

        expect(forgetSession).toHaveBeenCalledTimes(1);
        expect(forgetSession).toHaveBeenCalledWith(sessionId);
        expect(SessionViewCache.get(SessionViewCache.key(projectId, sessionId))).toBeUndefined();
        expect(ChatComposerDraft.readState(sessionId).text).toBe('');
        expect(sessions.setComposerDraftJson).toHaveBeenCalledWith(sessionId, null);
        expect(AgentFinishedNotification.stopKeepAliveService).toHaveBeenCalledWith(sessionId);
    });

    it('会话视图缓存只清目标会话，同项目其它会话不受影响', () => {
        const projectId = 'p1';
        SessionViewCache.set(SessionViewCache.key(projectId, 's1'), {messages: [], hasMoreMessages: false});
        SessionViewCache.set(SessionViewCache.key(projectId, 's2'), {messages: [], hasMoreMessages: false});

        SessionLifecycleManager.evict('s1', {projectId, forgetSession: jest.fn(), sessions: {
            getComposerDraftJson: jest.fn(async () => ({ok: true as const, value: null})),
            setComposerDraftJson: jest.fn(async () => ({ok: true as const, value: true})),
        }});

        expect(SessionViewCache.get(SessionViewCache.key(projectId, 's1'))).toBeUndefined();
        expect(SessionViewCache.get(SessionViewCache.key(projectId, 's2'))).toBeDefined();
    });
});
