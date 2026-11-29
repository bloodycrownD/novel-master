/**
 * T-D2 启动清理：触发一次后台清理 + 一次图标扫尾；孤儿图标被删、在用项目的图标保留。
 */
import {beforeEach, describe, expect, it, jest} from '@jest/globals';

jest.mock('@/features/projects/repository/project-icon.repository', () => ({
    ProjectIconRepository: {
        list: jest.fn(),
        remove: jest.fn(async () => ({ok: true, value: undefined})),
    },
}));

const {
    StartupCleanupManager,
} = require('@/features/projects/manager/startup-cleanup.manager');
const {
    ProjectIconRepository,
} = require('@/features/projects/repository/project-icon.repository');

type Repo = {purgeDeleted: jest.Mock; list: jest.Mock};

function makeRepo(): Repo {
    return {
        purgeDeleted: jest.fn(async () => ({ok: true, value: 2})),
        list: jest.fn(async () => [
            {id: 'p1', name: 'P1'},
            {id: 'p2', name: 'P2'},
        ]),
    };
}

beforeEach(() => {
    jest.clearAllMocks();
    ProjectIconRepository.list.mockImplementation(async () => ({
        ok: true,
        value: ['p1.jpg', 'ghost.jpg', 'orphan.jpg'],
    }));
});

describe('runStartupCleanup（T-D2）', () => {
    it('触发一次后台清理；只删不在项目列表里的图标，在用项目的图标保留', async () => {
        const repo = makeRepo();
        await StartupCleanupManager.run(repo);

        expect(repo.purgeDeleted).toHaveBeenCalledTimes(1);
        expect(repo.list).toHaveBeenCalledTimes(1);
        expect(ProjectIconRepository.list).toHaveBeenCalledTimes(1);
        expect(
            ProjectIconRepository.remove.mock.calls
                .map((call: unknown[]) => call[0])
                .sort(),
        ).toEqual(['ghost', 'orphan']);
    });

    it('后台清理失败不影响图标扫尾', async () => {
        const repo = makeRepo();
        repo.purgeDeleted.mockImplementation(async () => ({
            ok: false,
            error: new Error('db locked'),
        }));
        await StartupCleanupManager.run(repo);
        expect(ProjectIconRepository.remove).toHaveBeenCalledTimes(2);
    });

    it('项目列表读不到时一个图标都不删', async () => {
        const repo: Repo = makeRepo();
        repo.list.mockImplementation(async () => {
            throw new Error('db closed');
        });
        await StartupCleanupManager.run(repo);
        expect(ProjectIconRepository.remove).not.toHaveBeenCalled();
    });

    it('图标目录读不到时跳过扫尾，不抛错', async () => {
        const repo = makeRepo();
        ProjectIconRepository.list.mockImplementation(async () => ({
            ok: false,
            error: new Error('enoent'),
        }));
        await expect(StartupCleanupManager.run(repo)).resolves.toBeUndefined();
        expect(ProjectIconRepository.remove).not.toHaveBeenCalled();
    });

    it('后台清理抛错也不向调用方冒泡', async () => {
        const repo = makeRepo();
        repo.purgeDeleted.mockImplementation(async () => {
            throw new Error('boom');
        });
        await expect(StartupCleanupManager.run(repo)).resolves.toBeUndefined();
        expect(ProjectIconRepository.remove).toHaveBeenCalledTimes(2);
    });
});
