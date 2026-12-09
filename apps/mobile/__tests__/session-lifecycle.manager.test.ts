/**
 * T-M1（Step 9）：SessionLifecycleManager.deleteFlow 的忙碌拦截与后台链、
 * evict 的集中清内存（流单元遗忘口、会话视图缓存、输入草稿、保活服务）。
 * 替身写法（spec service-composition §10.2）：直调 createSessionLifecycle 工厂 +
 * 字面量假 deps，不经 runtime / holder。
 */
import {beforeEach, describe, expect, it, jest} from '@jest/globals';
import {AppError, ErrorCodes} from '@novel-master/core/common';
import type {SessionLifecycleManagerDeps} from '@/lib/service/chat/port/session-lifecycle.port';

jest.mock('@/lib/manager/agent-finished-notification.manager', () => ({
    AgentFinishedNotification: {
        stopKeepAliveService: jest.fn(async () => undefined),
    },
}));

const {createSessionLifecycle} = require('@/lib/service/chat/impl/session-lifecycle.service');
const {SessionViewCache} = require('@/lib/logic/chat/chat-session-view-cache');
const {ChatComposerDraft} = require('@/lib/logic/chat/composer-draft');
const {AgentFinishedNotification} = require('@/lib/manager/agent-finished-notification.manager');

type Repo = {
    markDeleted: jest.Mock;
};

function makeRepo(): Repo {
    return {
        markDeleted: jest.fn(async () => ({ok: true, value: undefined})),
    };
}

function makeDeps(repo: Repo, forgetSession: (sessionId: string) => void): SessionLifecycleManagerDeps {
    return {
        sessionRepo: repo as unknown as SessionLifecycleManagerDeps['sessionRepo'],
        sessions: {
            getComposerDraftJson: jest.fn(async () => ({ok: true as const, value: null})),
            setComposerDraftJson: jest.fn(async () => ({ok: true as const, value: true})),
        } as unknown as SessionLifecycleManagerDeps['sessions'],
        notifications: AgentFinishedNotification as unknown as SessionLifecycleManagerDeps['notifications'],
        forgetSession,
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
        const result = await createSessionLifecycle(makeDeps(repo, evict)).deleteFlow(ids, new Set(['s2']));

        expect(result.ok).toBe(false);
        const error = (result as {error: AppError}).error;
        expect(error.key).toBe('SESSION_BUSY');
        expect(error.code).toBe(ErrorCodes.SESSION_BUSY.code);
        expect(JSON.stringify(error.details)).toContain('s2');
        expect(repo.markDeleted).not.toHaveBeenCalled();
        expect(evict).not.toHaveBeenCalled();
    });

    it('markDeleted 返回忙碌（core 守卫拒绝）时原样透传，后台链不跑', async () => {
        const repo = makeRepo();
        repo.markDeleted.mockImplementation(async () => ({ok: false, error: new AppError('SESSION_BUSY')}));
        const evict = jest.fn();
        const result = await createSessionLifecycle(makeDeps(repo, evict)).deleteFlow(ids, new Set<string>());

        expect(result.ok).toBe(false);
        expect((result as {error: AppError}).error.key).toBe('SESSION_BUSY');
        expect(evict).not.toHaveBeenCalled();
    });

    // purge-deleted 的安排已收进 core 删除事务（Maintenance.schedule after-commit），
    // 「删除成功后安排 purge」断言由 packages/core/test/chat/chat.services.test.ts 承接。
    it('成功时 markDeleted 之后同步阶段即结束：evict 每个 id 被调', async () => {
        const repo = makeRepo();
        const evict = jest.fn();
        const result = await createSessionLifecycle(makeDeps(repo, evict)).deleteFlow(ids, new Set<string>());

        expect(result).toEqual({ok: true, value: undefined});
        expect(repo.markDeleted).toHaveBeenCalledTimes(1);
        expect(repo.markDeleted.mock.calls[0]).toEqual([ids]);
        expect(evict).toHaveBeenCalledTimes(2);
        expect(evict).toHaveBeenNthCalledWith(1, 's1');
        expect(evict).toHaveBeenNthCalledWith(2, 's2');
    });

    it('后台链抛错（evict 注入口异常）不冒泡', async () => {
        const repo = makeRepo();
        const evict = jest.fn(() => {
            throw new Error('boom');
        });
        const result = await createSessionLifecycle(makeDeps(repo, evict)).deleteFlow(ids, new Set<string>());
        expect(result.ok).toBe(true);
        await new Promise(resolve => setTimeout(resolve, 0));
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

        createSessionLifecycle({
            sessionRepo: makeRepo() as unknown as SessionLifecycleManagerDeps['sessionRepo'],
            sessions: sessions as unknown as SessionLifecycleManagerDeps['sessions'],
            notifications: AgentFinishedNotification as unknown as SessionLifecycleManagerDeps['notifications'],
            forgetSession,
        }).evict(sessionId, projectId);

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

        createSessionLifecycle({
            sessionRepo: makeRepo() as unknown as SessionLifecycleManagerDeps['sessionRepo'],
            sessions: {
                getComposerDraftJson: jest.fn(async () => ({ok: true as const, value: null})),
                setComposerDraftJson: jest.fn(async () => ({ok: true as const, value: true})),
            } as unknown as SessionLifecycleManagerDeps['sessions'],
            notifications: AgentFinishedNotification as unknown as SessionLifecycleManagerDeps['notifications'],
            forgetSession: jest.fn(),
        }).evict('s1', projectId);

        expect(SessionViewCache.get(SessionViewCache.key(projectId, 's1'))).toBeUndefined();
        expect(SessionViewCache.get(SessionViewCache.key(projectId, 's2'))).toBeDefined();
    });
});
