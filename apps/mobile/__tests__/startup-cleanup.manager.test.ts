/**
 * T-D2 / T-M2 启动清理：触发一次后台清理，再清上次没清完的已删会话、续做中断的异步复制；
 * 任一步失败不阻断后续。
 */
import {beforeEach, describe, expect, it, jest} from '@jest/globals';

const mockWarnings: unknown[][] = [];
jest.mock('@novel-master/core/log', () => ({
    LogFactory: {create: () => ({warn: (...args: unknown[]) => mockWarnings.push(args)})},
}));

const {
    StartupCleanupManager,
} = require('@/lib/manager/startup-cleanup.manager');

type Repo = {purgeDeleted: jest.Mock};
type SessionRepo = {purgeDeleted: jest.Mock; resumeCopies: jest.Mock};

function makeRepo(): Repo {
    return {
        purgeDeleted: jest.fn(async () => ({ok: true, value: 2})),
    };
}

function makeSessionRepo(): SessionRepo {
    return {
        purgeDeleted: jest.fn(async () => ({ok: true, value: 1})),
        resumeCopies: jest.fn(async () => ({ok: true, value: 1})),
    };
}

beforeEach(() => {
    jest.clearAllMocks();
    mockWarnings.length = 0;
});

describe('runStartupCleanup（T-D2 / T-M2）', () => {
    it('项目 purge 的业务失败（内层 Result err）同样进警告分支，后续清理照跑', async () => {
        const repo = makeRepo();
        repo.purgeDeleted.mockImplementation(async () => ({
            ok: false,
            error: new Error('db busy'),
        }));
        const sessions = makeSessionRepo();
        await StartupCleanupManager.run(repo, sessions);

        expect(mockWarnings).toContainEqual(['startup purge failed', {error: expect.any(Error)}]);
        expect(sessions.purgeDeleted).toHaveBeenCalledTimes(1);
        expect(sessions.resumeCopies).toHaveBeenCalledTimes(1);
    });

    it('后台清理失败不影响会话清理', async () => {
        const repo = makeRepo();
        repo.purgeDeleted.mockImplementation(async () => ({
            ok: false,
            error: new Error('db locked'),
        }));
        const sessions = makeSessionRepo();
        await StartupCleanupManager.run(repo, sessions);
        expect(sessions.purgeDeleted).toHaveBeenCalledTimes(1);
        expect(sessions.resumeCopies).toHaveBeenCalledTimes(1);
    });

    it('后台清理抛错也不向调用方冒泡', async () => {
        const repo = makeRepo();
        repo.purgeDeleted.mockImplementation(async () => {
            throw new Error('boom');
        });
        await expect(StartupCleanupManager.run(repo, makeSessionRepo())).resolves.toBeUndefined();
    });

    it('（T-M2）项目 purge、会话 purge、resumeCopies 依次各跑一次', async () => {
        const repo = makeRepo();
        const sessions = makeSessionRepo();
        await StartupCleanupManager.run(repo, sessions);

        expect(repo.purgeDeleted).toHaveBeenCalledTimes(1);
        expect(sessions.purgeDeleted).toHaveBeenCalledTimes(1);
        expect(sessions.resumeCopies).toHaveBeenCalledTimes(1);
        const order = (fn: jest.Mock): number => fn.mock.invocationCallOrder[0] as number;
        expect(order(repo.purgeDeleted)).toBeLessThan(order(sessions.purgeDeleted));
        expect(order(sessions.purgeDeleted)).toBeLessThan(order(sessions.resumeCopies));
    });

    it('（T-M2）会话 purge 失败不阻断 resumeCopies，也不冒泡', async () => {
        const sessions = makeSessionRepo();
        sessions.purgeDeleted.mockImplementation(async () => ({
            ok: false,
            error: new Error('db locked'),
        }));
        await expect(StartupCleanupManager.run(makeRepo(), sessions)).resolves.toBeUndefined();
        expect(sessions.resumeCopies).toHaveBeenCalledTimes(1);
    });

    it('（T-M2）resumeCopies 失败或抛错都不阻断、不冒泡', async () => {
        const sessions = makeSessionRepo();
        sessions.resumeCopies.mockImplementation(async () => ({
            ok: false,
            error: new Error('copy resume failed'),
        }));
        await expect(StartupCleanupManager.run(makeRepo(), sessions)).resolves.toBeUndefined();

        const throwing = makeSessionRepo();
        throwing.resumeCopies.mockImplementation(async () => {
            throw new Error('boom');
        });
        await expect(StartupCleanupManager.run(makeRepo(), throwing)).resolves.toBeUndefined();
    });
});
