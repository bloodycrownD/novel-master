/**
 * lib/repository/session.repository：导出面收敛。get 已删（生产零消费——取单条
 * 会话的调用方都直呼 core sessions.get），其余成员仍逐个转发 core 会话服务。
 */
import {beforeEach, describe, expect, it, jest} from '@jest/globals';
import type {ChatSession} from '@novel-master/core/chat';
import {createSessionRepository} from '@/lib/repository/impl/session.repository';

function makeSession(overrides: Partial<ChatSession> = {}): ChatSession {
    return {
        id: 's1',
        projectId: 'p1',
        title: null,
        parentSessionId: null,
        createdAtMs: 1,
        updatedAtMs: 2,
        deletedAtMs: null,
        copyStatus: null,
        copySourceSessionId: null,
        copySourceSeq: null,
        ...overrides,
    };
}

function makeSessions() {
    return {
        listByProject: jest.fn(async () => ({ok: true as const, value: [makeSession()]})),
        get: jest.fn(async () => ({ok: true as const, value: makeSession()})),
        create: jest.fn(async () => ({ok: true as const, value: makeSession()})),
        rename: jest.fn(async () => ({ok: true as const, value: makeSession()})),
        copy: jest.fn(async () => ({ok: true as const, value: makeSession()})),
        delete: jest.fn(async () => ({ok: true as const, value: undefined})),
        purgeDeleted: jest.fn(async () => ({ok: true as const, value: 0})),
        resumeCopies: jest.fn(async () => ({ok: true as const, value: undefined})),
    };
}

type CoreSessions = Parameters<typeof createSessionRepository>[0];

beforeEach(() => {
    jest.clearAllMocks();
});

describe('session.repository', () => {
    it('get 不在导出面上（零消费已删）；其余成员仍转发 core 会话服务', async () => {
        const sessions = makeSessions();
        const repo = createSessionRepository(sessions as unknown as CoreSessions);

        expect('get' in repo).toBe(false);
        const listed = await repo.listByProject('p1');
        expect(listed.ok).toBe(true);
        expect(sessions.listByProject).toHaveBeenCalledWith('p1');
        expect(sessions.get).not.toHaveBeenCalled();
    });
});
