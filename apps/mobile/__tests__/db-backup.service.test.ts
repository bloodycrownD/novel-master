import {CoreServices} from '@novel-master/core/registry';
import {maintenanceBusy} from '@/lib/logic/storage/db-maintenance-busy';
import {Container} from '@/lib/container';

const mockCheckpoint = jest.fn();
const mockPauseReopen = jest.fn();
const mockResumeReopen = jest.fn();
const mockClose = jest.fn();
const mockGetConnection = jest.fn();
const mockGetPath = jest.fn();
const mockCp = jest.fn();
const mockExists = jest.fn();
const mockStat = jest.fn();
const mockUnlink = jest.fn();
const mockWriteFile = jest.fn();
const mockReadFile = jest.fn();
const mockWriteStreamWrite = jest.fn();
const mockWriteStreamClose = jest.fn();
const mockWriteStream = jest.fn();
const mockSlice = jest.fn();
const mockSaveDocuments = jest.fn();
const mockPick = jest.fn();
const mockKeepLocalCopy = jest.fn();
const mockAgentActive = jest.fn();
const mockDumpSnapshot = jest.fn();
const mockScrubInDatabase = jest.fn();
const mockRestoreSnapshot = jest.fn();
const mockOpen = jest.fn();
const mockRestoreConnClose = jest.fn();
const mockRegisterDriver = jest.fn();

// BackupTableManager/BackupRepository 经 TdbcTemplate 与 Transactional.scoped 真走 conn：补 execute/query
// 两个原语（execute 结果一律被忽略、query 在空库快照场景回空行集），让备份登记表链路不在驱动层炸。
const liveConn = {
    tag: 'live',
    execute: async () => ({changes: 0, lastInsertRowid: 0}),
    query: async () => [],
};
const restoreConn = {close: mockRestoreConnClose};

jest.mock('@novel-master/core/common', () => {
    // 真模块整体保留（同链路的 i18n translator 等依赖不砍）；只把头校验锚到
    // 下沉 core 的纯函数真实现（测试覆盖「拒绝非 SQLite 字节」的真实分支），
    // TdbcOpen 换成 open 桩（驱动整改后 TdbcOpen 自驱动出口搬来本出口，恢复链
    // 短连接的开关都拦到这里）。
    const actual = jest.requireActual('@novel-master/core/common');
    return {
        ...actual,
        SqliteBackupHeader: jest.requireActual(
            '../../../packages/core/dist/internal/infra/db-backup/sqlite-backup-header.js',
        ).SqliteBackupHeader,
        TdbcOpen: {open: (...args: unknown[]) => mockOpen(...args)},
    };
});

jest.mock('@/lib/infra/db/connection', () => {
    const legacy = {
    checkpointMobileDatabase: (...args: unknown[]) => mockCheckpoint(...args),
    closeMobileConnection: (...args: unknown[]) => mockClose(...args),
    pauseReopen: (...args: unknown[]) => mockPauseReopen(...args),
    resumeReopen: (...args: unknown[]) => mockResumeReopen(...args),
    getMobileConnection: (...args: unknown[]) => mockGetConnection(...args),
    registerMobileOpSqliteDriver: (...args: unknown[]) =>
        mockRegisterDriver(...args),
};
    return {...legacy, MobileDb: {checkpointMobileDatabase: legacy.checkpointMobileDatabase, pauseReopen: legacy.pauseReopen, resumeReopen: legacy.resumeReopen, closeMobileConnection: legacy.closeMobileConnection, getMobileConnection: legacy.getMobileConnection, registerMobileOpSqliteDriver: legacy.registerMobileOpSqliteDriver}};
});

jest.mock('@/lib/infra/db/db-file-path', () => ({
    MobileDatabaseFilePath: {resolve: (...args: unknown[]) => mockGetPath(...args)},
}));

jest.mock('react-native', () => ({
    Platform: {OS: 'android'},
    // registry 模块级引 manager 链（agent-finished-notification 的模块级 AppState
    // 注册随对象装配进 registry 的 import 图）：本套件不触前台/后台行为，给最小
    // AppState 替身让 import 走通。
    AppState: {addEventListener: () => ({remove: () => undefined}), currentState: 'active'},
}));

jest.mock('react-native-blob-util', () => ({
    __esModule: true,
    default: {
        fs: {
            dirs: {CacheDir: '/cache', DatabasesDir: '/db'},
            cp: (...args: unknown[]) => mockCp(...args),
            exists: (...args: unknown[]) => mockExists(...args),
            stat: (...args: unknown[]) => mockStat(...args),
            unlink: (...args: unknown[]) => mockUnlink(...args),
            writeFile: (...args: unknown[]) => mockWriteFile(...args),
            readFile: (...args: unknown[]) => mockReadFile(...args),
            writeStream: (...args: unknown[]) => mockWriteStream(...args),
            slice: (...args: unknown[]) => mockSlice(...args),
        },
    },
}));

jest.mock('@react-native-documents/picker', () => ({
    saveDocuments: (...args: unknown[]) => mockSaveDocuments(...args),
    pick: (...args: unknown[]) => mockPick(...args),
    keepLocalCopy: (...args: unknown[]) => mockKeepLocalCopy(...args),
    types: {allFiles: '*/*'},
    errorCodes: {OPERATION_CANCELED: 'OPERATION_CANCELED'},
    isErrorWithCode: () => false,
}));

const emptySnapshot = {
    secret: [],
    llm_provider: [],
    llm_saved_model: [],
};

describe('db-backup.service', () => {
    // R10/R11 缩壳后：事务、AGENT_BUSY 守卫与取消 scope 登记住核心 MaintenanceService
    //（守卫 tracker 经核心内部行 agentActivityTracker 登记假件——对象装配后守卫住
    // 常驻行管理器，内部行登记走引擎条目表），本壳只留 busy 计数与选择器编排。
    // 对象装配改道（原 new DefaultDbBackupService(deps) 直构）：conn 条目登记后取
    // dbBackup 行；maintenanceRepository / fileIoRepository / documentIoRepository 用登记行真实例
    //（平台注入点：blobFs / MobileDb / 库路径，由本文件的 react-native-blob-util
    // 与 documents/picker mock 兜住）。
    Container.register('conn', liveConn as never);
    // 核心 conn 条目同源登记：maintenanceRepository 经核心 maintenance 行的备份长任务
    // （DatabaseBackupExport）在核心侧经 CoreContainer 取 conn——两端登记表都要有这一代连接。
    CoreServices.register('conn', liveConn as never);
    (CoreServices as unknown as {register(name: string, value: unknown): void}).register('agentActivityTracker', {isActive: () => mockAgentActive()});
    // 服务商三表备份读写口已随驱动整改归位 manager/db-backup（ProviderTableBackupManager，
    // 零参托管单例行）。核心侧 manager 每次调用经 CoreContainer.get('providerTableBackupManager')
    // 取行（条目先于行缓存，登记假件即拦住全链路）：连接是调用时才知道的值、各方法首参收——
    // dump(conn) / restore(conn, 快照) / scrubInDatabase(conn, 路径, 'export_db')
    // 三段断言期望值原样保住。
    (CoreServices as unknown as {register(name: string, value: unknown): void}).register(
        'providerTableBackupManager',
        {
            // 三方法随仓储统一返回 Result 收口：假件按端口契约包 Result.ok，断言面仍打在 mock* 上。
            dump: async (conn: unknown) => ({ok: true as const, value: await mockDumpSnapshot(conn)}),
            restore: async (conn: unknown, snapshot: unknown) => {
                await mockRestoreSnapshot(conn, snapshot);
                return {ok: true as const, value: undefined};
            },
            scrubInDatabase: async (conn: unknown, attachPath: unknown, alias: unknown) => {
                await mockScrubInDatabase(conn, attachPath, alias);
                return {ok: true as const, value: undefined};
            },
        },
    );
    const backup = Container.get('dbBackup');
    const onRebootstrap = jest.fn();
    /** bytes 导入临时文件的内存镜像（writeStream 落盘的 ascii 串）。 */
    let bytesTmpContent = '';
    /** slice 切出的伴生头文件内容（readSourceHead 的「切头 16 字节再整读」约定）。 */
    const slicedHeads = new Map<string, string>();

    beforeEach(() => {
        mockCheckpoint.mockReset().mockResolvedValue({ok: true, value: undefined});
        mockClose.mockReset().mockResolvedValue(undefined);
        mockPauseReopen.mockReset();
        mockResumeReopen.mockReset();
        mockGetConnection.mockReset().mockResolvedValue(liveConn);
        mockGetPath.mockReset().mockResolvedValue('/db/novel_master_vfs');
        mockCp.mockReset().mockResolvedValue(undefined);
        mockExists.mockReset().mockResolvedValue(true);
        mockStat.mockReset().mockResolvedValue({size: 1024});
        mockUnlink.mockReset().mockResolvedValue(undefined);
        mockWriteFile.mockReset().mockResolvedValue(undefined);
        mockReadFile.mockReset();
        mockWriteStreamWrite.mockReset().mockResolvedValue(undefined);
        mockWriteStreamClose.mockReset().mockResolvedValue(undefined);
        mockWriteStream.mockReset().mockResolvedValue({
            write: mockWriteStreamWrite,
            close: mockWriteStreamClose,
        });
        // bytes 导入的内存文件镜像：write 落进 bytesTmpContent，slice 切头 16 字节到
        // 伴生头文件，readFile 按路径对答（readSourceHead 约定见 maintenance.repository.ts）。
        bytesTmpContent = '';
        slicedHeads.clear();
        mockSlice.mockReset().mockResolvedValue(undefined);
        mockWriteStreamWrite.mockImplementation(async (chunk: string) => {
            bytesTmpContent += chunk;
        });
        mockSlice.mockImplementation(async (_src: string, dest: string, start: number, end: number) => {
            slicedHeads.set(dest, bytesTmpContent.slice(start, end));
            return undefined;
        });
        mockReadFile.mockImplementation(async (path: string) => slicedHeads.get(path) ?? '');
        mockSaveDocuments.mockReset().mockResolvedValue([{}]);
        mockPick.mockReset();
        mockKeepLocalCopy.mockReset();
        mockAgentActive.mockReset().mockReturnValue(false);
        mockDumpSnapshot.mockReset().mockResolvedValue(emptySnapshot);
        mockScrubInDatabase.mockReset().mockResolvedValue(undefined);
        mockRestoreSnapshot.mockReset().mockResolvedValue(undefined);
        mockOpen.mockReset().mockResolvedValue(restoreConn);
        mockRestoreConnClose.mockReset().mockResolvedValue(undefined);
        mockRegisterDriver.mockReset();
        onRebootstrap.mockReset();
    });

    it('export calls checkpoint, copies db, and scrubs provider tables on copy', async () => {
        await backup.exportViaPicker();

        expect(mockCheckpoint).toHaveBeenCalledWith(liveConn);
        expect(mockGetPath).toHaveBeenCalled();
        const tmpPath = '/cache/nmbackup.db';
        expect(mockCp).toHaveBeenCalledWith('/db/novel_master_vfs', tmpPath);
        expect(mockScrubInDatabase).toHaveBeenCalledWith(
            liveConn,
            '/cache/nmbackup.db',
            'export_db',
        );
        expect(mockSaveDocuments).toHaveBeenCalledWith(
            expect.objectContaining({fileName: 'nmbackup.db'}),
        );
    });

    it('rejects export when agent is running', async () => {
        mockAgentActive.mockReturnValue(true);
        // R11 守卫进核心入口（选择器窗口先于守卫）：write 段沿核心守卫以 AGENT_BUSY
        // reject（document-io 的失败通道是 throw，见 document-io.port 头注释），
        // 错误键与文案口径不变（红线 R4 守卫搬家不换语义）。
        const rejection: unknown = await backup.exportViaPicker().then(
            () => {
                throw new Error('expected AGENT_BUSY rejection');
            },
            (error: unknown) => error,
        );
        expect((rejection as {key?: string}).key).toBe('AGENT_BUSY');
        expect((rejection as {message?: string}).message).toMatch(/Agent/);
        // 守卫在动库之前拦截：checkpoint / 拷贝 / scrub 均未发生。
        expect(mockCheckpoint).not.toHaveBeenCalled();
        expect(mockCp).not.toHaveBeenCalled();
        expect(mockScrubInDatabase).not.toHaveBeenCalled();
    });

    it('rejects import when agent is running (guard fires in the core import segment)', async () => {
        mockAgentActive.mockReturnValue(true);
        // R11 守卫进核心入口（选择器窗口先于守卫）：选完文件后，核心导入段守卫沿
        // Result.err 拒绝（outcomeToImportResult 通道）；文案口径不变。
        mockPick.mockResolvedValue([{uri: 'content://backup'}]);
        mockKeepLocalCopy.mockResolvedValue([
            {status: 'success', localUri: 'file:///cache/import.nmbackup'},
        ]);
        mockStat.mockResolvedValue({size: 1024});
        const importGuard = await backup.importViaPicker(onRebootstrap);
        expect(importGuard.ok).toBe(false);
        if (!importGuard.ok) {
            expect(importGuard.error.key).toBe('AGENT_BUSY');
            expect(importGuard.error.message).toMatch(/Agent/);
        }
        // 守卫在事务前拦截：快照 dump / 关连接 / 拷贝均未发生，runtime 不重建。
        expect(mockDumpSnapshot).not.toHaveBeenCalled();
        expect(mockClose).not.toHaveBeenCalled();
        expect(mockCp).not.toHaveBeenCalled();
        expect(onRebootstrap).not.toHaveBeenCalled();
    });

    it('import uses path-level cp (no whole-file read / writeFile)', async () => {
        mockPick.mockResolvedValue([{uri: 'content://backup'}]);
        mockKeepLocalCopy.mockResolvedValue([
            {status: 'success', localUri: 'file:///cache/import.nmbackup'},
        ]);

        await backup.importViaPicker(onRebootstrap);

        expect(mockDumpSnapshot).toHaveBeenCalledWith(liveConn);
        expect(mockClose).toHaveBeenCalled();
        expect(mockCp).toHaveBeenCalledWith(
            '/cache/import.nmbackup',
            '/db/novel_master_vfs',
        );
        expect(mockReadFile).not.toHaveBeenCalled();
        expect(mockWriteFile).not.toHaveBeenCalled();
        expect(mockOpen).toHaveBeenCalled();
        expect(mockRestoreSnapshot).toHaveBeenCalledWith(
            restoreConn,
            emptySnapshot,
        );
        expect(mockRestoreConnClose).toHaveBeenCalled();
        expect(onRebootstrap).toHaveBeenCalled();
    });

    it('provider-restore reopen registers the driver via the single-point helper', async () => {
        // 驱动注册表是 last-wins：恢复用的短连接必须走 db/connection 导出的
        // 单点注册（带 AppState 后台探测），不能自己直接调无参的
        // registerOpSqliteDriver() 把带参版本覆盖掉。
        await backup.importFromPath('/cache/single-point.nmbackup');

        expect(mockRegisterDriver).toHaveBeenCalledTimes(1);
    });

    it('rejects tiny backup via stat without reading body', async () => {
        mockPick.mockResolvedValue([{uri: 'content://bad'}]);
        mockKeepLocalCopy.mockResolvedValue([
            {status: 'success', localUri: 'file:///cache/bad.nmbackup'},
        ]);
        mockStat.mockResolvedValue({size: 8});

        // 四期签名：已知失败沿 Result.err 回传，不再 reject。
        const tinyResult = await backup.importViaPicker(onRebootstrap);
        expect(tinyResult.ok).toBe(false);
        if (!tinyResult.ok) {
            expect(tinyResult.error.message).toMatch(/文件过小/);
        }
        expect(mockReadFile).not.toHaveBeenCalled();
        expect(onRebootstrap).not.toHaveBeenCalled();
    });

    it('exportDatabaseBackupToPath checkpoints, copies, and scrubs without dialog', async () => {
        const destPath = '/cache/cloud-sync-snapshot.nmbackup';
        await backup.exportToPath(destPath);

        expect(mockCheckpoint).toHaveBeenCalledWith(liveConn);
        expect(mockGetPath).toHaveBeenCalled();
        expect(mockCp).toHaveBeenCalledWith('/db/novel_master_vfs', destPath);
        expect(mockScrubInDatabase).toHaveBeenCalledWith(
            liveConn,
            destPath,
            'export_db',
        );
        expect(mockSaveDocuments).not.toHaveBeenCalled();
    });

    it('WAL 导入：先关连接再拷回退副本，覆盖后删掉主库旁的 -wal/-shm', async () => {
        const srcPath = '/cache/import-snapshot.nmbackup';
        const calls: string[] = [];
        mockClose.mockImplementation(async () => {
            calls.push('close');
        });
        mockPauseReopen.mockImplementation(() => {
            calls.push('pauseReopen');
        });
        mockResumeReopen.mockImplementation(() => {
            calls.push('resumeReopen');
        });
        mockCp.mockImplementation(async (from: string, to: string) => {
            calls.push(`cp:${from}->${to}`);
        });
        mockExists.mockImplementation(async (path: string) => path !== '/db/novel_master_vfs-shm');
        mockUnlink.mockImplementation(async (path: string) => {
            calls.push(`unlink:${path}`);
        });

        const imported = await backup.importFromPath(srcPath);

        expect(imported.ok).toBe(true);
        expect(calls).toEqual([
            'pauseReopen',
            'close',
            'cp:/db/novel_master_vfs->/db/novel_master_vfs.nmbackup.bak',
            'cp:/cache/import-snapshot.nmbackup->/db/novel_master_vfs',
            'unlink:/db/novel_master_vfs-wal',
            'resumeReopen',
        ]);
    });

    it('WAL 导入：回退副本拷贝失败时也解除闸门（否则此后取连接永远挂起）', async () => {
        mockCp.mockImplementation(async (from: string) => {
            if (from === '/db/novel_master_vfs') throw new Error('disk full');
        });

        const imported = await backup.importFromPath('/cache/import-snapshot.nmbackup');

        expect(imported.ok).toBe(false);
        expect(mockPauseReopen).toHaveBeenCalledTimes(1);
        expect(mockResumeReopen).toHaveBeenCalledTimes(1);
    });

    it('WAL 导入：关连接之后的失败走 DB_BACKUP_IMPORT_FAILED，picker 链路据此重建 runtime', async () => {
        // 回退副本拷贝失败（关连接之后的第一处失败点）：连接已关、库文件保持旧库。
        // 修前返回普通 Err 且不重建，runtime 会持有一条已关闭的连接直到重启。
        mockCp.mockImplementation(async (from: string) => {
            if (from === '/db/novel_master_vfs') throw new Error('disk full');
        });

        const imported = await backup.importFromPath('/cache/import-snapshot.nmbackup');
        expect(imported.ok).toBe(false);
        if (!imported.ok) {
            expect(imported.error.key).toBe('DB_BACKUP_IMPORT_FAILED');
            expect(backup.importInvalidatedRuntime(imported.error)).toBe(true);
            expect(imported.error.message).toMatch(/已恢复/);
        }

        mockPick.mockResolvedValue([{uri: 'content://backup'}]);
        mockKeepLocalCopy.mockResolvedValue([
            {status: 'success', localUri: 'file:///cache/import.nmbackup'},
        ]);
        const picked = await backup.importViaPicker(onRebootstrap);
        expect(picked.ok).toBe(false);
        // 失败路径同样触发重建：不留已关闭的连接。
        expect(onRebootstrap).toHaveBeenCalled();
    });

    it('WAL 导入：覆盖失败且回滚也失败 → 文案走 rollback_failed，message 带回滚副本路径', async () => {
        // 回退副本拷得成功；覆盖与回滚两步 cp 都失败。
        mockCp.mockImplementation(async (_from: string, to: string) => {
            if (to === '/db/novel_master_vfs') throw new Error('disk full');
        });

        const imported = await backup.importFromPath('/cache/import-snapshot.nmbackup');
        expect(imported.ok).toBe(false);
        if (!imported.ok) {
            expect(imported.error.key).toBe('DB_BACKUP_IMPORT_FAILED');
            expect(imported.error.messageKey).toBe('error.db_backup.rollback_failed');
            expect(imported.error.message).toContain('/db/novel_master_vfs.nmbackup.bak');
            expect(imported.error.message).toContain('disk full');
            expect(imported.error.message).not.toMatch(/已恢复/);
        }
    });

    it('校验期失败（未到关连接）不标记 runtime 作废，picker 链路不重建', async () => {
        mockPick.mockResolvedValue([{uri: 'content://bad'}]);
        mockKeepLocalCopy.mockResolvedValue([
            {status: 'success', localUri: 'file:///cache/bad.nmbackup'},
        ]);
        mockStat.mockResolvedValue({size: 8});

        const tooSmall = await backup.importViaPicker(onRebootstrap);
        expect(tooSmall.ok).toBe(false);
        if (!tooSmall.ok) {
            expect(tooSmall.error.key).toBe('INFRA_VALIDATION_FAILED');
            expect(backup.importInvalidatedRuntime(tooSmall.error)).toBe(false);
        }
        expect(mockClose).not.toHaveBeenCalled();
        expect(onRebootstrap).not.toHaveBeenCalled();
    });

    it('WAL 导出：checkpoint 报 busy 时失败并带出错误，不拷贝库文件', async () => {
        const error = new Error('wal not truncated');
        mockCheckpoint.mockResolvedValue({ok: false, error});

        await expect(backup.exportViaPicker()).rejects.toBe(error);

        expect(mockCp).not.toHaveBeenCalled();
        expect(mockScrubInDatabase).not.toHaveBeenCalled();
        expect(maintenanceBusy.isBusy()).toBe(false);
    });

    it('importDatabaseBackupFromBytes chunks to temp then path-imports', async () => {
        const bytes = new Uint8Array(Buffer.from('SQLite format 3\0padding'));

        await backup.importFromBytes(bytes);

        expect(mockWriteStream).toHaveBeenCalled();
        expect(mockWriteStreamWrite).toHaveBeenCalled();
        expect(mockWriteStreamClose).toHaveBeenCalled();
        expect(mockCp).toHaveBeenCalledWith(
            expect.stringMatching(/\/cache\/import-bytes-\d+\.nmbackup/),
            '/db/novel_master_vfs',
        );
        expect(mockWriteFile).not.toHaveBeenCalled();
        expect(mockDumpSnapshot).toHaveBeenCalledWith(liveConn);
        expect(mockClose).toHaveBeenCalled();
        expect(mockRestoreSnapshot).toHaveBeenCalledWith(
            restoreConn,
            emptySnapshot,
        );
        expect(mockRestoreConnClose).toHaveBeenCalled();
        expect(onRebootstrap).not.toHaveBeenCalled();
        expect(mockUnlink).toHaveBeenCalled();
    });

    it('importDatabaseBackupFromPath uses cp instead of base64 writeFile', async () => {
        const srcPath = '/cache/import-snapshot.nmbackup';
        mockExists.mockResolvedValue(true);
        mockStat.mockResolvedValue({size: 64});

        await backup.importFromPath(srcPath);

        expect(mockStat).toHaveBeenCalledWith(srcPath);
        expect(mockReadFile).not.toHaveBeenCalled();
        expect(mockDumpSnapshot).toHaveBeenCalledWith(liveConn);
        expect(mockClose).toHaveBeenCalled();
        expect(mockCp).toHaveBeenCalledWith(srcPath, '/db/novel_master_vfs');
        expect(mockWriteFile).not.toHaveBeenCalled();
        expect(mockRestoreSnapshot).toHaveBeenCalled();
    });

    it('importDatabaseBackupFromBytes rejects invalid sqlite bytes', async () => {
        const bytes = new Uint8Array(Buffer.from('not sqlite'));

        // 四期签名：已知失败沿 Result.err 回传，不再 reject。
        const invalidResult = await backup.importFromBytes(bytes);
        expect(invalidResult.ok).toBe(false);
        if (!invalidResult.ok) {
            expect(invalidResult.error.message).toMatch(/不是有效的/);
        }
        // R10 后魔数校验走「临时文件切头 16 字节再断言」（落盘先于校验）：
        // 无效字节在事务前被拦下，库面零触达。
        expect(mockDumpSnapshot).not.toHaveBeenCalled();
        expect(mockClose).not.toHaveBeenCalled();
    });

    it('ic-20: exportDatabaseBackupToPath 期间 busy 为 true，结束后 false（底层覆盖云同步直调）', async () => {
        expect(maintenanceBusy.isBusy()).toBe(false);
        const busySamples: boolean[] = [];
        // 采样点挂在链路中段（scrub）：底层 acquire 之后、release 之前
        mockScrubInDatabase.mockImplementation(async () => {
            busySamples.push(maintenanceBusy.isBusy());
        });

        await backup.exportToPath('/cache/busy-probe.nmbackup');

        expect(busySamples).toEqual([true]);
        expect(maintenanceBusy.isBusy()).toBe(false);
    });

    it('ic-20: importDatabaseBackupFromPath 期间 busy 恒 true（含「关连接+覆盖库文件」窗口），结束后 false', async () => {
        expect(maintenanceBusy.isBusy()).toBe(false);
        const busySamples: boolean[] = [];
        mockDumpSnapshot.mockImplementation(async () => {
            busySamples.push(maintenanceBusy.isBusy());
            return emptySnapshot;
        });
        mockRestoreSnapshot.mockImplementation(async () => {
            busySamples.push(maintenanceBusy.isBusy());
        });

        await backup.importFromPath('/cache/busy-probe.nmbackup');

        expect(busySamples).toEqual([true, true]);
        expect(maintenanceBusy.isBusy()).toBe(false);
    });

    it('ic-20: 上层 importDatabaseBackup 外层计数兜底——链路期间 true、onRebootstrap 之后 false', async () => {
        expect(maintenanceBusy.isBusy()).toBe(false);
        mockPick.mockResolvedValue([{uri: 'content://backup'}]);
        mockKeepLocalCopy.mockResolvedValue([
            {status: 'success', localUri: 'file:///cache/import.nmbackup'},
        ]);
        const busyAtRestore: boolean[] = [];
        mockRestoreSnapshot.mockImplementation(async () => {
            busyAtRestore.push(maintenanceBusy.isBusy());
        });

        await backup.importViaPicker(onRebootstrap);

        // 底层 + 外层嵌套计数期间为 true；结束后（onRebootstrap 已先于 release
        // 执行）归零
        expect(busyAtRestore).toEqual([true]);
        expect(onRebootstrap).toHaveBeenCalled();
        expect(maintenanceBusy.isBusy()).toBe(false);
    });

    it('ic-20: 底层导入失败路径同样释放计数（finally 配对，不泄漏）', async () => {
        expect(maintenanceBusy.isBusy()).toBe(false);
        mockStat.mockResolvedValue({size: 8});

        // 四期签名：已知失败沿 Result.err 回传，不再 reject；busy 计数仍由 finally 配对释放。
        const tooSmall = await backup.importFromPath('/cache/too-small.nmbackup');
        expect(tooSmall.ok).toBe(false);
        if (!tooSmall.ok) {
            expect(tooSmall.error.message).toMatch(/文件过小/);
        }
        expect(maintenanceBusy.isBusy()).toBe(false);
    });
});
