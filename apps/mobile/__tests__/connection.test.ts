import {MobileDatabaseFilePath, QUICK_SQLITE_DEFAULT_LOCATION} from '@/lib/infra/db/db-file-path';
import {MobileDb} from '@/lib/infra/db/connection';
import {MOBILE_VFS_DB_NAME} from '@/lib/infra/db/constants';

const mockExists = jest.fn();
const mockOpen = jest.fn();
const mockBootstrap = jest.fn();

jest.mock('react-native-blob-util', () => ({
    __esModule: true,
    default: {
        fs: {
            dirs: {
                DocumentDir: '/data/files',
                LibraryDir: '/data/library',
            },
            exists: (...args: unknown[]) => mockExists(...args),
        },
    },
}));

// TdbcOpen 随驱动整改自 @novel-master/core/driver/tdbc 搬到 @novel-master/core/common，
// mock 目标跟着生产 import 走：真模块整体保留（AppError / Result 等依赖不砍），只桩 open。
jest.mock('@novel-master/core/common', () => ({
    ...jest.requireActual('@novel-master/core/common'),
    TdbcOpen: {open: (...args: unknown[]) => mockOpen(...args)},
}));

jest.mock('@novel-master/core', () => ({
    NovelMasterBootstrap: {
        init: (...args: unknown[]) => mockBootstrap(...args),
    },
}));

jest.mock('@novel-master/tdbc-driver-op-sqlite/native', () => ({
    OpSqliteNativeRegister: {register: jest.fn()},
}));

jest.mock('@/lib/utils/mobile-secret-cipher', () => ({
    MobileSecretCipher: {
        get: () => ({ok: true, value: {algo: 'test-secret-cipher'}}),
    },
}));

jest.mock('@novel-master/tokenizer-driver-rn/native', () => ({
    TokenizerRnRegister: {register: jest.fn()},
}));

describe('mobile database file path', () => {
    beforeEach(() => {
        MobileDatabaseFilePath.clearCache();
        mockExists.mockReset();
    });

    it('builds quick-sqlite default layout under DocumentDir', () => {
        expect(MobileDatabaseFilePath.buildCandidates()).toContain(
            `/data/files/${QUICK_SQLITE_DEFAULT_LOCATION}/${MOBILE_VFS_DB_NAME}`,
        );
        expect(MobileDatabaseFilePath.buildCandidates()).toContain(
            `/data/files/${QUICK_SQLITE_DEFAULT_LOCATION}/${MOBILE_VFS_DB_NAME}.db`,
        );
        expect(MobileDatabaseFilePath.buildCandidates()).toContain(
            `/data/files/${MOBILE_VFS_DB_NAME}`,
        );
    });

    it('builds op-sqlite default layout under Android databases dir', () => {
        // Android 上 op-sqlite 默认把库落在 files 的兄弟 databases 目录，
        // 文件名不带 .db 后缀；.db 变体作为候选一并保留。
        const candidates = MobileDatabaseFilePath.buildCandidates();
        expect(candidates).toContain(`/data/databases/${MOBILE_VFS_DB_NAME}`);
        expect(candidates).toContain(`/data/databases/${MOBILE_VFS_DB_NAME}.db`);
    });

    it('keeps quick-sqlite candidates ahead of op-sqlite ones', () => {
        // 驱动层对旧布局绝对路径优先打开，探测顺序要保持一致，
        // 备份拷贝的目标才不会和驱动实际打开的文件错开。
        const candidates = MobileDatabaseFilePath.buildCandidates();
        const legacyIndex = candidates.indexOf(
            `/data/files/${QUICK_SQLITE_DEFAULT_LOCATION}/${MOBILE_VFS_DB_NAME}`,
        );
        const opSqliteIndex = candidates.indexOf(
            `/data/databases/${MOBILE_VFS_DB_NAME}`,
        );
        expect(legacyIndex).toBeGreaterThanOrEqual(0);
        expect(opSqliteIndex).toBeGreaterThan(legacyIndex);
    });

    it('probe falls back to op-sqlite layout when legacy files absent', async () => {
        mockExists.mockImplementation(
            async (path: string) => path === `/data/databases/${MOBILE_VFS_DB_NAME}`,
        );
        const path = await MobileDatabaseFilePath.probeAndCache();
        expect(path).toBe(`/data/databases/${MOBILE_VFS_DB_NAME}`);
        expect(MobileDatabaseFilePath.get()).toBe(path);
    });

    it('get uses default layout without DatabasesDir', () => {
        expect(MobileDatabaseFilePath.get()).toBe(
            `/data/files/${QUICK_SQLITE_DEFAULT_LOCATION}/${MOBILE_VFS_DB_NAME}`,
        );
    });

    it('probeAndCache picks first existing candidate', async () => {
        mockExists.mockImplementation(async (path: string) =>
            path.endsWith(`${MOBILE_VFS_DB_NAME}.db`),
        );
        const path = await MobileDatabaseFilePath.probeAndCache();
        expect(path).toBe(
            `/data/files/${QUICK_SQLITE_DEFAULT_LOCATION}/${MOBILE_VFS_DB_NAME}.db`,
        );
        expect(MobileDatabaseFilePath.get()).toBe(path);
    });
});

describe('getMobileConnection bootstrap failure', () => {
    beforeEach(() => {
        mockExists.mockReset();
        mockOpen.mockReset();
        mockBootstrap.mockReset();
        // 失败路径会打 cause 链日志，测试里不需要真输出。
        jest.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(async () => {
        jest.restoreAllMocks();
        // 重置 connection 模块的 conn / initPromise，避免状态串到其他用例。
        await MobileDb.closeMobileConnection();
    });

    it('closes the opened connection when bootstrap rejects, and reopen works after reset', async () => {
        // bootstrap 抛错时 conn 尚未赋值，MobileDb.closeMobileConnection() 关不到这条
        // 连接；open 拿到的连接必须在意料外的路径上被手动 close，否则文件
        // 句柄和 WAL 锁泄漏，Android 重试 open 同一个库时可能互锁。
        const leakingConn = {close: jest.fn().mockResolvedValue(undefined)};
        mockOpen.mockResolvedValueOnce(leakingConn);
        mockBootstrap.mockRejectedValueOnce(new Error('bootstrap boom'));

        await expect(MobileDb.getMobileConnection()).rejects.toThrow('bootstrap boom');
        expect(mockOpen).toHaveBeenCalledTimes(1);
        expect(leakingConn.close).toHaveBeenCalledTimes(1);

        // 重试路径：bootstrap 失败后 initPromise 仍是那个 rejected 的 Promise，
        // 直接重调不会重新 open；实际重试要先 MobileDb.closeMobileConnection() 重置
        // initPromise，再重新走 open。
        await MobileDb.closeMobileConnection();
        const retryConn = {close: jest.fn().mockResolvedValue(undefined)};
        mockOpen.mockResolvedValueOnce(retryConn);
        mockBootstrap.mockResolvedValueOnce(undefined);

        await expect(MobileDb.getMobileConnection()).resolves.toBe(retryConn);
        expect(mockOpen).toHaveBeenCalledTimes(2);
        expect(retryConn.close).not.toHaveBeenCalled();
    });
});

describe('mobile 换库闸门', () => {
    beforeEach(() => {
        mockOpen.mockReset();
        mockBootstrap.mockReset().mockResolvedValue(undefined);
        mockExists.mockReset();
    });

    afterEach(async () => {
        MobileDb.resumeReopen();
        await MobileDb.closeMobileConnection();
    });

    it('闸门置位期间 getMobileConnection 挂起且不触发 TdbcOpen.open，解除后才开库', async () => {
        MobileDb.pauseReopen();
        mockOpen.mockResolvedValue({close: jest.fn()});

        let opened = false;
        const pending = MobileDb.getMobileConnection().then(conn => {
            opened = true;
            return conn;
        });
        await new Promise(resolve => setTimeout(resolve, 20));
        expect(opened).toBe(false);
        expect(mockOpen).not.toHaveBeenCalled();

        MobileDb.resumeReopen();
        await pending;
        expect(mockOpen).toHaveBeenCalledTimes(1);
    });

    it('已有连接时闸门不影响取连接；重复 pause 不覆盖第一道闸门', async () => {
        const conn = {close: jest.fn()};
        mockOpen.mockResolvedValue(conn);
        await MobileDb.getMobileConnection();

        MobileDb.pauseReopen();
        MobileDb.pauseReopen();
        expect(await MobileDb.getMobileConnection()).toBe(conn);

        await MobileDb.closeMobileConnection();
        const pending = MobileDb.getMobileConnection();
        MobileDb.resumeReopen();
        await pending;
        expect(mockOpen).toHaveBeenCalledTimes(2);
    });
});

describe('mobile checkpoint（WAL 导出前）', () => {
    it('走 query 读 busy 列，busy=0 时返回 Ok', async () => {
        const query = jest.fn().mockResolvedValue([{busy: 0, log: 12, checkpointed: 12}]);
        const execute = jest.fn().mockResolvedValue({changes: 0});

        const checkpointed = await MobileDb.checkpointMobileDatabase({query, execute} as never);

        expect(checkpointed.ok).toBe(true);
        expect(query).toHaveBeenCalledWith('PRAGMA wal_checkpoint(TRUNCATE)');
        expect(execute).not.toHaveBeenCalled();
    });

    it('busy≠0 时返回 Err（有读事务挡住，WAL 没截断）', async () => {
        const query = jest.fn().mockResolvedValue([{busy: 1, log: 5, checkpointed: 5}]);

        const checkpointed = await MobileDb.checkpointMobileDatabase({query} as never);

        expect(checkpointed.ok).toBe(false);
        if (!checkpointed.ok) {
            expect(checkpointed.error.message).not.toBe('');
        }
    });

    it('没有返回行时按失败处理', async () => {
        const query = jest.fn().mockResolvedValue([]);

        const checkpointed = await MobileDb.checkpointMobileDatabase({query} as never);

        expect(checkpointed.ok).toBe(false);
    });
});
