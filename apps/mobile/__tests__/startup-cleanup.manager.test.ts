/**
 * T-D2 / T-M2 启动清理：触发一次后台清理 + 图标文件与 emoji 键两次扫尾（孤儿被清、在用项目的
 * 保留），再清上次没清完的已删会话、续做中断的异步复制；任一步失败不阻断后续。
 */
import {beforeEach, describe, expect, it, jest} from '@jest/globals';

jest.mock('@/lib/repository/project-icon.repository', () => ({
    ProjectIconRepository: {
        list: jest.fn(),
        remove: jest.fn(async () => ({ok: true, value: undefined})),
        listEmojiProjectIds: jest.fn(async () => ({ok: true, value: []})),
        clearEmoji: jest.fn(async () => ({ok: true, value: undefined})),
    },
}));

const mockWarnings: unknown[][] = [];
jest.mock('@novel-master/core/log', () => ({
    LogFactory: {create: () => ({warn: (...args: unknown[]) => mockWarnings.push(args)})},
}));

const {
    StartupCleanupManager,
} = require('@/lib/manager/startup-cleanup.manager');
const {
    ProjectIconRepository,
} = require('@/lib/repository/project-icon.repository');

type Repo = {purgeDeleted: jest.Mock; list: jest.Mock};
type SessionRepo = {purgeDeleted: jest.Mock; resumeCopies: jest.Mock};

function makeRepo(): Repo {
    return {
        purgeDeleted: jest.fn(async () => ({ok: true, value: 2})),
        list: jest.fn(async () => [
            {id: 'p1', name: 'P1'},
            {id: 'p2', name: 'P2'},
        ]),
    };
}

function makeSessionRepo(): SessionRepo {
    return {
        purgeDeleted: jest.fn(async () => ({ok: true, value: 1})),
        resumeCopies: jest.fn(async () => ({ok: true, value: 1})),
    };
}

/** KKV 假口：cleanup 只透传它，断言的是仓储方法收到的参数。 */
const appUi = {
    get: jest.fn(),
    set: jest.fn(async () => undefined),
    listKeys: jest.fn(async () => []),
};

beforeEach(() => {
    jest.clearAllMocks();
    mockWarnings.length = 0;
    ProjectIconRepository.list.mockImplementation(async () => ({
        ok: true,
        value: ['p1.jpg', 'ghost.jpg', 'orphan.jpg'],
    }));
});

describe('runStartupCleanup（T-D2 / T-M2）', () => {
    it('触发一次后台清理；只删不在项目列表里的图标，在用项目的图标保留', async () => {
        const repo = makeRepo();
        await StartupCleanupManager.run(repo, makeSessionRepo(), appUi);

        expect(repo.purgeDeleted).toHaveBeenCalledTimes(1);
        expect(repo.list).toHaveBeenCalledTimes(1);
        expect(ProjectIconRepository.list).toHaveBeenCalledTimes(1);
        expect(
            ProjectIconRepository.remove.mock.calls
                .map((call: unknown[]) => call[1])
                .sort(),
        ).toEqual(['ghost', 'orphan']);
    });

    it('孤儿项目的 emoji 键也被清，在用项目的不动', async () => {
        ProjectIconRepository.listEmojiProjectIds.mockImplementation(async () => ({
            ok: true,
            value: ['p1', 'ghost-m'],
        }));
        const repo = makeRepo();
        await StartupCleanupManager.run(repo, makeSessionRepo(), appUi);
        expect(ProjectIconRepository.clearEmoji).toHaveBeenCalledTimes(1);
        expect(ProjectIconRepository.clearEmoji).toHaveBeenCalledWith(appUi, 'ghost-m');
    });

    it('appUi 未就绪时文件扫尾照跑，emoji 键扫尾跳过，会话清理照跑', async () => {
        const repo = makeRepo();
        const sessions = makeSessionRepo();
        await StartupCleanupManager.run(repo, sessions, null);
        expect(ProjectIconRepository.remove).toHaveBeenCalledTimes(2);
        expect(ProjectIconRepository.listEmojiProjectIds).not.toHaveBeenCalled();
        expect(sessions.purgeDeleted).toHaveBeenCalledTimes(1);
        expect(sessions.resumeCopies).toHaveBeenCalledTimes(1);
    });

    it('项目 purge 的业务失败（内层 Result err）同样进警告分支，扫尾与后续清理照跑', async () => {
        const repo = makeRepo();
        repo.purgeDeleted.mockImplementation(async () => ({
            ok: false,
            error: new Error('db busy'),
        }));
        const sessions = makeSessionRepo();
        await StartupCleanupManager.run(repo, sessions, appUi);

        expect(mockWarnings).toContainEqual(['startup purge failed', {error: expect.any(Error)}]);
        expect(ProjectIconRepository.remove).toHaveBeenCalledTimes(2);
        expect(sessions.purgeDeleted).toHaveBeenCalledTimes(1);
        expect(sessions.resumeCopies).toHaveBeenCalledTimes(1);
    });

    it('后台清理失败不影响图标扫尾，会话清理照跑', async () => {
        const repo = makeRepo();
        repo.purgeDeleted.mockImplementation(async () => ({
            ok: false,
            error: new Error('db locked'),
        }));
        const sessions = makeSessionRepo();
        await StartupCleanupManager.run(repo, sessions, appUi);
        expect(ProjectIconRepository.remove).toHaveBeenCalledTimes(2);
        expect(sessions.purgeDeleted).toHaveBeenCalledTimes(1);
        expect(sessions.resumeCopies).toHaveBeenCalledTimes(1);
    });

    it('项目列表读不到时一个图标都不删，但会话清理不阻断', async () => {
        const repo: Repo = makeRepo();
        repo.list.mockImplementation(async () => {
            throw new Error('db closed');
        });
        const sessions = makeSessionRepo();
        await StartupCleanupManager.run(repo, sessions, appUi);
        expect(ProjectIconRepository.remove).not.toHaveBeenCalled();
        expect(ProjectIconRepository.clearEmoji).not.toHaveBeenCalled();
        expect(sessions.purgeDeleted).toHaveBeenCalledTimes(1);
        expect(sessions.resumeCopies).toHaveBeenCalledTimes(1);
    });

    it('图标目录读不到时跳过文件扫尾，emoji 键扫尾照跑', async () => {
        const repo = makeRepo();
        ProjectIconRepository.list.mockImplementation(async () => ({
            ok: false,
            error: new Error('enoent'),
        }));
        ProjectIconRepository.listEmojiProjectIds.mockImplementation(async () => ({
            ok: true,
            value: ['ghost-m'],
        }));
        const sessions = makeSessionRepo();
        await expect(StartupCleanupManager.run(repo, sessions, appUi)).resolves.toBeUndefined();
        expect(ProjectIconRepository.remove).not.toHaveBeenCalled();
        expect(ProjectIconRepository.clearEmoji).toHaveBeenCalledWith(appUi, 'ghost-m');
    });

    it('后台清理抛错也不向调用方冒泡', async () => {
        const repo = makeRepo();
        repo.purgeDeleted.mockImplementation(async () => {
            throw new Error('boom');
        });
        await expect(StartupCleanupManager.run(repo, makeSessionRepo(), appUi)).resolves.toBeUndefined();
        expect(ProjectIconRepository.remove).toHaveBeenCalledTimes(2);
    });

    it('（T-M2）项目 purge、会话 purge、resumeCopies 依次各跑一次', async () => {
        const repo = makeRepo();
        const sessions = makeSessionRepo();
        await StartupCleanupManager.run(repo, sessions, appUi);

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
        await expect(StartupCleanupManager.run(makeRepo(), sessions, appUi)).resolves.toBeUndefined();
        expect(sessions.resumeCopies).toHaveBeenCalledTimes(1);
        expect(ProjectIconRepository.remove).toHaveBeenCalledTimes(2);
    });

    it('（T-M2）resumeCopies 失败或抛错都不阻断、不冒泡', async () => {
        const sessions = makeSessionRepo();
        sessions.resumeCopies.mockImplementation(async () => ({
            ok: false,
            error: new Error('copy resume failed'),
        }));
        await expect(StartupCleanupManager.run(makeRepo(), sessions, appUi)).resolves.toBeUndefined();

        const throwing = makeSessionRepo();
        throwing.resumeCopies.mockImplementation(async () => {
            throw new Error('boom');
        });
        await expect(StartupCleanupManager.run(makeRepo(), throwing, appUi)).resolves.toBeUndefined();
    });
});
