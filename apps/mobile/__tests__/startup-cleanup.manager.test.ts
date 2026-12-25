/**
 * T-D2 / T-M2 启动收尾：扫掉项目图标功能的存量数据（emoji 键 + 图标文件），
 * 再续做中断的异步复制；任一步失败不阻断后续。已删项目/会话的 purge 不再在
 * 这里触发——core bootstrap 事务外段的 Maintenance.runAllAtStartup 含
 * purge-deleted 任务（变更点 34），启动时全跑一遍承接。
 */
import {beforeEach, describe, expect, it, jest} from '@jest/globals';
import {Container} from '@/lib/container';

const mockWarnings: unknown[][] = [];
// 只换 LogFactory 收警告；Result 用真实现——manager 的 resumeCopies 兜底走 Result.err，
// 整模块 mock 会把 Result 一并 mock 掉（读 err 报 undefined）。
jest.mock('@novel-master/core/common', () => ({
    ...jest.requireActual<Record<string, unknown>>('@novel-master/core/common'),
    LogFactory: {create: () => ({warn: (...args: unknown[]) => mockWarnings.push(args)})},
}));

const {
    StartupCleanupManager,
} = require('@/lib/manager/startup-cleanup.manager');

type SessionRepository = {resumeCopies: jest.Mock};
type AppUi = {listKeys: jest.Mock; set: jest.Mock};

const ICON_DIR = '/doc/files/images/project-icon';

function makeSessionRepository(): SessionRepository {
    return {
        resumeCopies: jest.fn(async () => ({ok: true, value: 1})),
    };
}

function makeAppUi(keys: string[] = []): AppUi {
    return {listKeys: jest.fn(async () => ({ok: true as const, value: keys})), set: jest.fn(async () => ({ok: true as const, value: undefined}))};
}

/** 文件桩：目录存在、可列出给定文件、记录 unlink 调用。 */
function makeFileIo(files: string[] = [], opts: {dirExists?: boolean} = {}) {
    const unlink = jest.fn(async () => undefined);
    const ls = jest.fn(async () => files);
    const exists = jest.fn(async (path: string) => (opts.dirExists === false ? false : path === ICON_DIR));
    return {fileIo: {blobFs: () => ({dirs: {DocumentDir: '/doc/files'}, ls, unlink, exists})}, ls, unlink, exists};
}

/** 依赖经登记表现取（构造注入退役）：sessionService / uiPrefRepository / fileIoRepository 三假件登记进行表再跑 run()。 */
function stubRows(sessionService: SessionRepository, appUi: AppUi, fileIo: unknown): void {
    Container.register('sessionService', sessionService as never);
    Container.register('uiPrefRepository', appUi as never);
    Container.register('fileIoRepository', fileIo as never);
}

beforeEach(() => {
    jest.clearAllMocks();
    mockWarnings.length = 0;
});

describe('runStartupCleanup（T-D2 / T-M2）', () => {
    it('（T-M2）resumeCopies 失败或抛错都不阻断、不冒泡', async () => {
        const sessions = makeSessionRepository();
        sessions.resumeCopies.mockImplementation(async () => ({
            ok: false,
            error: new Error('copy resume failed'),
        }));
        stubRows(sessions, makeAppUi(), makeFileIo().fileIo);
        await expect(new StartupCleanupManager().run()).resolves.toBeUndefined();

        const throwing = makeSessionRepository();
        throwing.resumeCopies.mockImplementation(async () => {
            throw new Error('boom');
        });
        stubRows(throwing, makeAppUi(), makeFileIo().fileIo);
        await expect(new StartupCleanupManager().run()).resolves.toBeUndefined();
    });
});

describe('图标扫尾（功能已删的存量清理）', () => {
    it('存量 emoji 键逐个写空、图标文件逐个删除，其它键不动', async () => {
        const appUi = makeAppUi(['theme', 'projectIconEmoji.p1', 'projectIconEmoji.p2']);
        const {fileIo, unlink} = makeFileIo(['p1.jpg', 'p2.jpg']);
        stubRows(makeSessionRepository(), appUi, fileIo);
        await new StartupCleanupManager().run();

        expect(appUi.set).toHaveBeenCalledTimes(2);
        expect(appUi.set).toHaveBeenCalledWith('projectIconEmoji.p1', '');
        expect(appUi.set).toHaveBeenCalledWith('projectIconEmoji.p2', '');
        expect(appUi.set).not.toHaveBeenCalledWith('theme', '');
        expect(unlink).toHaveBeenCalledTimes(2);
        expect(unlink).toHaveBeenCalledWith(`${ICON_DIR}/p1.jpg`);
        expect(unlink).toHaveBeenCalledWith(`${ICON_DIR}/p2.jpg`);
        expect(mockWarnings).toEqual([]);
    });

    it('图标扫尾失败（键读失败 / 目录不存在）不冒泡，run() 仍正常收尾并告警', async () => {
        const sessions = makeSessionRepository();
        const appUi = makeAppUi();
        appUi.listKeys.mockImplementation(async () => {
            return {ok: false as const, error: new Error('kkv busy')};
        });
        stubRows(sessions, appUi, makeFileIo(undefined, {dirExists: false}).fileIo);
        await expect(new StartupCleanupManager().run()).resolves.toBeUndefined();
        // 键读失败走 log.warn（mockWarnings 收到），目录不存在则文件扫尾整段跳过；两步都不冒泡。
        expect(mockWarnings.length).toBeGreaterThan(0);
    });
});
