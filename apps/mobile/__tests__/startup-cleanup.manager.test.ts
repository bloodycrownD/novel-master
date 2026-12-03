/**
 * T-D2 / T-M2 启动清理：触发一次后台清理，再扫掉项目图标功能的存量数据（emoji 键 +
 * 图标文件），最后清上次没清完的已删会话、续做中断的异步复制；任一步失败不阻断后续。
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
type AppUi = {listKeys: jest.Mock; set: jest.Mock};

const ICON_DIR = '/doc/files/images/project-icon';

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

function makeAppUi(keys: string[] = []): AppUi {
    return {listKeys: jest.fn(async () => keys), set: jest.fn(async () => undefined)};
}

/** 文件桩：目录存在、可列出给定文件、记录 unlink 调用。 */
function makeFileIo(files: string[] = [], opts: {dirExists?: boolean} = {}) {
    const unlink = jest.fn(async () => undefined);
    const ls = jest.fn(async () => files);
    const exists = jest.fn(async (path: string) => (opts.dirExists === false ? false : path === ICON_DIR));
    return {fileIo: {blobFs: () => ({dirs: {DocumentDir: '/doc/files'}, ls, unlink, exists})}, ls, unlink, exists};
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
        await StartupCleanupManager.run(repo, sessions, makeAppUi(), makeFileIo().fileIo);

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
        await StartupCleanupManager.run(repo, sessions, makeAppUi(), makeFileIo().fileIo);
        expect(sessions.purgeDeleted).toHaveBeenCalledTimes(1);
        expect(sessions.resumeCopies).toHaveBeenCalledTimes(1);
    });

    it('后台清理抛错也不向调用方冒泡', async () => {
        const repo = makeRepo();
        repo.purgeDeleted.mockImplementation(async () => {
            throw new Error('boom');
        });
        await expect(StartupCleanupManager.run(repo, makeSessionRepo(), makeAppUi(), makeFileIo().fileIo)).resolves.toBeUndefined();
    });

    it('（T-M2）项目 purge、会话 purge、resumeCopies 依次各跑一次', async () => {
        const repo = makeRepo();
        const sessions = makeSessionRepo();
        await StartupCleanupManager.run(repo, sessions, makeAppUi(), makeFileIo().fileIo);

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
        await expect(StartupCleanupManager.run(makeRepo(), sessions, makeAppUi(), makeFileIo().fileIo)).resolves.toBeUndefined();
        expect(sessions.resumeCopies).toHaveBeenCalledTimes(1);
    });

    it('（T-M2）resumeCopies 失败或抛错都不阻断、不冒泡', async () => {
        const sessions = makeSessionRepo();
        sessions.resumeCopies.mockImplementation(async () => ({
            ok: false,
            error: new Error('copy resume failed'),
        }));
        await expect(StartupCleanupManager.run(makeRepo(), sessions, makeAppUi(), makeFileIo().fileIo)).resolves.toBeUndefined();

        const throwing = makeSessionRepo();
        throwing.resumeCopies.mockImplementation(async () => {
            throw new Error('boom');
        });
        await expect(StartupCleanupManager.run(makeRepo(), throwing, makeAppUi(), makeFileIo().fileIo)).resolves.toBeUndefined();
    });
});

describe('图标扫尾（功能已删的存量清理）', () => {
    it('存量 emoji 键逐个写空、图标文件逐个删除，其它键不动', async () => {
        const appUi = makeAppUi(['theme', 'projectIconEmoji.p1', 'projectIconEmoji.p2']);
        const {fileIo, unlink} = makeFileIo(['p1.jpg', 'p2.jpg']);
        await StartupCleanupManager.run(makeRepo(), makeSessionRepo(), appUi, fileIo);

        expect(appUi.set).toHaveBeenCalledTimes(2);
        expect(appUi.set).toHaveBeenCalledWith('projectIconEmoji.p1', '');
        expect(appUi.set).toHaveBeenCalledWith('projectIconEmoji.p2', '');
        expect(appUi.set).not.toHaveBeenCalledWith('theme', '');
        expect(unlink).toHaveBeenCalledTimes(2);
        expect(unlink).toHaveBeenCalledWith(`${ICON_DIR}/p1.jpg`);
        expect(unlink).toHaveBeenCalledWith(`${ICON_DIR}/p2.jpg`);
        expect(mockWarnings).toEqual([]);
    });

    it('图标目录不存在时不删文件、不告警，清理照常完成', async () => {
        const appUi = makeAppUi(['projectIconEmoji.p1']);
        const {fileIo, unlink, exists} = makeFileIo([], {dirExists: false});
        await StartupCleanupManager.run(makeRepo(), makeSessionRepo(), appUi, fileIo);

        expect(exists).toHaveBeenCalledWith(ICON_DIR);
        expect(unlink).not.toHaveBeenCalled();
        expect(appUi.set).toHaveBeenCalledWith('projectIconEmoji.p1', '');
        expect(mockWarnings).toEqual([]);
    });

    it('再次启动幂等：已清空的状态下重复执行无副作用、不报错', async () => {
        const appUi = makeAppUi(['projectIconEmoji.p1']);
        const {fileIo, unlink} = makeFileIo([]);
        await StartupCleanupManager.run(makeRepo(), makeSessionRepo(), appUi, fileIo);
        await StartupCleanupManager.run(makeRepo(), makeSessionRepo(), appUi, fileIo);

        // 键值已空仍写空串（KKV 口没有 delete），状态不变；目录里已无文件可删。
        expect(appUi.set).toHaveBeenCalledTimes(2);
        expect(appUi.set).toHaveBeenCalledWith('projectIconEmoji.p1', '');
        expect(unlink).not.toHaveBeenCalled();
        expect(mockWarnings).toEqual([]);
    });

    it('emoji 键清扫失败只告警，文件扫尾与会话清理照跑', async () => {
        const appUi = makeAppUi(['projectIconEmoji.p1']);
        appUi.listKeys.mockRejectedValue(new Error('kkv busy'));
        const {fileIo, unlink} = makeFileIo(['p1.jpg']);
        await expect(StartupCleanupManager.run(makeRepo(), makeSessionRepo(), appUi, fileIo)).resolves.toBeUndefined();

        expect(mockWarnings).toContainEqual(['startup icon key sweep failed', {error: expect.any(Error)}]);
        expect(unlink).toHaveBeenCalledTimes(1);
        expect(mockWarnings).not.toContainEqual(['startup icon file sweep failed', expect.anything()]);
    });

    it('图标文件删除失败只告警，不向调用方冒泡', async () => {
        const appUi = makeAppUi([]);
        const stub = makeFileIo(['p1.jpg']);
        stub.unlink.mockRejectedValue(new Error('unlink failed'));
        await expect(StartupCleanupManager.run(makeRepo(), makeSessionRepo(), appUi, stub.fileIo)).resolves.toBeUndefined();

        expect(mockWarnings).toContainEqual(['startup icon file sweep failed', {error: expect.any(Error)}]);
    });
});
