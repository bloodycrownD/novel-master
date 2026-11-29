/**
 * T-D2 启动清理：触发一次后台清理 + 图标文件与 Material 键两次扫尾；孤儿被清、在用项目的保留。
 */
import {beforeEach, describe, expect, it, jest} from '@jest/globals';

jest.mock('@/lib/repository/project-icon.repository', () => ({
    ProjectIconRepository: {
        list: jest.fn(),
        remove: jest.fn(async () => ({ok: true, value: undefined})),
        listMaterialProjectIds: jest.fn(async () => ({ok: true, value: []})),
        clearMaterial: jest.fn(async () => ({ok: true, value: undefined})),
    },
}));

const {
    StartupCleanupManager,
} = require('@/lib/manager/startup-cleanup.manager');
const {
    ProjectIconRepository,
} = require('@/lib/repository/project-icon.repository');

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

/** KKV 假口：cleanup 只透传它，断言的是仓储方法收到的参数。 */
const appUi = {
    get: jest.fn(),
    set: jest.fn(async () => undefined),
    listKeys: jest.fn(async () => []),
};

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
        await StartupCleanupManager.run(repo, appUi);

        expect(repo.purgeDeleted).toHaveBeenCalledTimes(1);
        expect(repo.list).toHaveBeenCalledTimes(1);
        expect(ProjectIconRepository.list).toHaveBeenCalledTimes(1);
        expect(
            ProjectIconRepository.remove.mock.calls
                .map((call: unknown[]) => call[1])
                .sort(),
        ).toEqual(['ghost', 'orphan']);
    });

    it('孤儿项目的 Material 键也被清，在用项目的不动', async () => {
        ProjectIconRepository.listMaterialProjectIds.mockImplementation(async () => ({
            ok: true,
            value: ['p1', 'ghost-m'],
        }));
        const repo = makeRepo();
        await StartupCleanupManager.run(repo, appUi);
        expect(ProjectIconRepository.clearMaterial).toHaveBeenCalledTimes(1);
        expect(ProjectIconRepository.clearMaterial).toHaveBeenCalledWith(appUi, 'ghost-m');
    });

    it('appUi 未就绪时文件扫尾照跑，Material 键扫尾跳过', async () => {
        const repo = makeRepo();
        await StartupCleanupManager.run(repo, null);
        expect(ProjectIconRepository.remove).toHaveBeenCalledTimes(2);
        expect(ProjectIconRepository.listMaterialProjectIds).not.toHaveBeenCalled();
    });

    it('后台清理失败不影响图标扫尾', async () => {
        const repo = makeRepo();
        repo.purgeDeleted.mockImplementation(async () => ({
            ok: false,
            error: new Error('db locked'),
        }));
        await StartupCleanupManager.run(repo, appUi);
        expect(ProjectIconRepository.remove).toHaveBeenCalledTimes(2);
    });

    it('项目列表读不到时一个图标都不删', async () => {
        const repo: Repo = makeRepo();
        repo.list.mockImplementation(async () => {
            throw new Error('db closed');
        });
        await StartupCleanupManager.run(repo, appUi);
        expect(ProjectIconRepository.remove).not.toHaveBeenCalled();
        expect(ProjectIconRepository.clearMaterial).not.toHaveBeenCalled();
    });

    it('图标目录读不到时跳过文件扫尾，Material 键扫尾照跑', async () => {
        const repo = makeRepo();
        ProjectIconRepository.list.mockImplementation(async () => ({
            ok: false,
            error: new Error('enoent'),
        }));
        ProjectIconRepository.listMaterialProjectIds.mockImplementation(async () => ({
            ok: true,
            value: ['ghost-m'],
        }));
        await expect(StartupCleanupManager.run(repo, appUi)).resolves.toBeUndefined();
        expect(ProjectIconRepository.remove).not.toHaveBeenCalled();
        expect(ProjectIconRepository.clearMaterial).toHaveBeenCalledWith(appUi, 'ghost-m');
    });

    it('后台清理抛错也不向调用方冒泡', async () => {
        const repo = makeRepo();
        repo.purgeDeleted.mockImplementation(async () => {
            throw new Error('boom');
        });
        await expect(StartupCleanupManager.run(repo, appUi)).resolves.toBeUndefined();
        expect(ProjectIconRepository.remove).toHaveBeenCalledTimes(2);
    });
});
