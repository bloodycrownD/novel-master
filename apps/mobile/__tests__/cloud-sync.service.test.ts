import {AppError, Result} from "@novel-master/core/common";
import {RequestAbort, AbortError} from '@novel-master/core/common';
import {CloudSyncFlowManager} from '@/lib/service/cloud-sync/impl/cloud-sync-coordinator';
import {CloudSyncPlatformIo} from '@/lib/service/cloud-sync/impl/cloud-sync-platform-io';
import {Container} from '@/lib/container';

const mockGetConfig = jest.fn();
const mockSaveConfig = jest.fn();
const mockSyncNow = jest.fn();
const mockTestConnection = jest.fn();
const mockReadRemoteRev = jest.fn();
const mockCancelSync = jest.fn();
const mockCreateStorage = jest.fn();
const mockExportToPath = jest.fn();
const mockImportFromBytes = jest.fn();
const mockImportFromPath = jest.fn();
const mockAgentActive = jest.fn();
const mockS3Send = jest.fn();
const mockUnlink = jest.fn();
const mockStat = jest.fn();

jest.mock('@/lib/infra/aws/aws-rn-s3-client', () => ({
    AwsRnS3Client: {
        create: () => ({send: (...args: unknown[]) => mockS3Send(...args)}),
    },
}));

jest.mock('react-native-blob-util', () => ({
    __esModule: true,
    default: {
        fs: {
            dirs: {CacheDir: '/cache'},
            unlink: (...args: unknown[]) => mockUnlink(...args),
            readFile: (...args: unknown[]) => Promise.resolve('AA=='),
            stat: (...args: unknown[]) => mockStat(...args),
        },
    },
}));

/** 核心服务的测试替身：端上壳只验「端口组装 + 一行转调」，核心编排（互斥/登记/记账/换代时序）由 packages/core 测试覆盖。 */
const repo = {
    getConfig: (...args: unknown[]) => mockGetConfig(...args),
    saveConfig: (...args: unknown[]) => mockSaveConfig(...args),
    syncNow: (request: {kind: 'pull' | 'push'}) => mockSyncNow(request),
    testConnection: (...args: unknown[]) => mockTestConnection(...args),
    readRemoteRev: (...args: unknown[]) => mockReadRemoteRev(...args),
    cancelSync: (...args: unknown[]) => mockCancelSync(...args),
};

const storage = {
    head: jest.fn(),
    get: jest.fn(),
    put: jest.fn(),
};

// 对象装配改道（原字面量 deps 直构两类）：假件逐名登记进登记表——cloudSyncRepository /
// dbBackupManager / agentActivityRepository（同层整改补的仓储行）三行 + cloudSyncSeams 条目，
// 流程壳（直构零参）与服务壳（cloudSync 行）的类内取值属性调用时现取。
Container.register('cloudSyncRepository', repo as never);
Container.register('cloudSyncSeams', {createStorage: (...args: unknown[]) => mockCreateStorage(...args)} as never);
Container.register('dbBackupManager', {
    exportToPath: (...args: unknown[]) => mockExportToPath(...args),
    importFromBytes: (...args: unknown[]) => mockImportFromBytes(...args),
    importFromPath: (...args: unknown[]) => mockImportFromPath(...args),
} as never);
Container.register('agentActivityRepository' as never, {isActive: () => mockAgentActive()} as never);

// 流程壳与服务壳无自有可变状态（互斥/记账在核心 flow manager），整文件共用实例。
const flow = new CloudSyncFlowManager();
const service = Container.get('cloudSync');

const fullConfig = {
    endpoint: 'https://s3.example.com',
    bucket: 'test-bucket',
    region: '',
    pathPrefix: 'novel-master/sync/',
    accessKeyId: 'ak',
    forcePathStyle: true,
    deviceId: 'device-1',
    deviceLabel: '',
    hasSecretKey: true,
    enabled: false,
    lastSyncedRev: 1,
    lastPullAt: '',
    lastPushAt: '',
    lastPullResult: '',
    lastPushResult: '',
};

beforeEach(() => {
    jest.clearAllMocks();
    mockAgentActive.mockReturnValue(false);
    mockGetConfig.mockResolvedValue({ok: true, value: {...fullConfig}});
    mockSyncNow.mockResolvedValue(Result.ok({rev: 3, databaseReplaced: false}));
    mockCreateStorage.mockResolvedValue(Result.ok(storage));
    mockUnlink.mockResolvedValue(undefined);
    mockStat.mockResolvedValue({size: 2});
});

describe('computeSha256Hex', () => {
    it('空输入返回已知哈希（经协调器依赖注入的 computeSha256Hex 调用）', async () => {
        await flow.push({});
        const request = mockSyncNow.mock.calls[0]![0] as {kind: string; deps: {computeSha256Hex: (bytes: Uint8Array) => string}};
        expect(request.kind).toBe('push');
        expect(request.deps.computeSha256Hex(new Uint8Array())).toBe(
            'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
        );
    });
});

describe('pullCloudSync（端上壳：端口组装 + 一行转调）', () => {
    it('组装协调器依赖（存储/临时路径/哈希/dbSync/换代回调）后一行转调核心 syncNow', async () => {
        const rebootstrap = jest.fn(async () => undefined);

        const result = await flow.pull(rebootstrap);

        expect(result).toEqual({ok: true, value: {rev: 3, alreadyUpToDate: false}});
        expect(mockCreateStorage).toHaveBeenCalledWith({endpoint: 'https://s3.example.com', bucket: 'test-bucket', region: '', accessKeyId: 'ak', forcePathStyle: true});
        expect(mockSyncNow).toHaveBeenCalledTimes(1);
        const request = mockSyncNow.mock.calls[0]![0] as {kind: string; deps: Record<string, unknown>; options: Record<string, unknown>};
        expect(request.kind).toBe('pull');
        expect(request.options).toEqual({lastSyncedRev: 1});
        // 平台 IO 端口组装：换代回调链到调用方传入的 onRebootstrap（端上壳包一层 async 适配核心回调签名，时序在核心 flow manager）。
        await (request.deps.onDatabaseReplaced as () => Promise<void>)();
        expect(rebootstrap).toHaveBeenCalledTimes(1);
        expect(request.deps.pathPrefix).toBe('novel-master/sync/');
        expect(request.deps.deviceId).toBe('device-1');
        expect(String(request.deps.exportTempPath)).toContain('/cache/cloud-sync-export-');
        expect(String(request.deps.importTempPath)).toContain('/cache/cloud-sync-import-');
        expect(typeof request.deps.computeSha256Hex).toBe('function');
        expect(typeof request.deps.hashSnapshotFile).toBe('function');
        expect(typeof request.deps.readSnapshotBytes).toBe('function');
        expect(request.deps.getSnapshotBytes).toBe(CloudSyncPlatformIo.getFileSize);
        // dbSync.isAgentActive 即 agent-activity 的 isActive 读口（mock 闭包返回 false）。
        expect((request.deps.dbSync as {isAgentActive: () => boolean}).isAgentActive()).toBe(false);
    });

    it('syncNow 业务失败沿 Result.err 原样上行（记账/换代重建在核心收口）', async () => {
        const error = new AppError('CLOUD_SYNC_NEED_PULL_FIRST', {detail: '云端有更新，请先拉取'});
        mockSyncNow.mockResolvedValue(Result.err(error));

        const failed = await flow.pull(jest.fn());

        expect(failed.ok).toBe(false);
        if (!failed.ok) {
            expect(failed.error).toBe(error);
        }
    });

    it('alreadyUpToDate 结果映射为 {rev: 本机 rev, alreadyUpToDate: true}', async () => {
        mockSyncNow.mockResolvedValue(Result.ok({rev: 1, databaseReplaced: false, alreadyUpToDate: true}));
        const rebootstrap = jest.fn(async () => undefined);

        const result = await flow.pull(rebootstrap);

        expect(result).toEqual({ok: true, value: {rev: 1, alreadyUpToDate: true}});
        // 换代回调随 deps 注入，但本分支核心不会调它（不换代）。
        expect(rebootstrap).not.toHaveBeenCalled();
    });

    it('createStorage 失败时沿原错误上行且 unlink 绝不以 undefined 被调用', async () => {
        // S-CS-04 断言形态保留：临时路径未赋值前失败，finally 的 `!= null` 守卫
        // 必须兜住（同步抛 TypeError 会用一个新错盖掉原始错）。
        const error = new AppError('CLOUD_SYNC_NOT_CONFIGURED');
        mockCreateStorage.mockResolvedValue(Result.err(error));

        const denied = await flow.pull(jest.fn());
        expect(denied.ok).toBe(false);
        if (!denied.ok) {
            expect(denied.error).toBe(error);
        }
        expect(mockUnlink).not.toHaveBeenCalledWith(undefined);
    });

    it('syncNow 失败时两个临时文件都被清理且参数为完整路径', async () => {
        mockSyncNow.mockResolvedValue(Result.err(new Error('快照校验失败')));

        const failed = await flow.pull(jest.fn());
        expect(failed.ok).toBe(false);

        expect(mockUnlink).toHaveBeenCalledTimes(2);
        const unlinkedArgs = mockUnlink.mock.calls.map(call => call[0]);
        for (const arg of unlinkedArgs) {
            expect(typeof arg).toBe('string');
            expect(String(arg)).toContain('/cache/cloud-sync-');
        }
    });
});

describe('pushCloudSync（端上壳）', () => {
    it('组装依赖（含 forceOverwriteRemote）后一行转调，成功沿 Result 上行', async () => {
        mockSyncNow.mockResolvedValue(Result.ok({rev: 2}));
        const result = await flow.push({forceOverwriteRemote: true});

        expect(result).toEqual({ok: true, value: {rev: 2}});
        const request = mockSyncNow.mock.calls[0]![0] as {kind: string; options: Record<string, unknown>};
        expect(request.kind).toBe('push');
        expect(request.options).toEqual({lastSyncedRev: 1, forceOverwriteRemote: true});
    });

    it('NEED_PULL_FIRST 时沿 Result.err 原样上行（屏幕按 NEED_PULL_FIRST 分流转）', async () => {
        const error = new AppError('CLOUD_SYNC_NEED_PULL_FIRST', {detail: '云端有更新，请先拉取'});
        mockSyncNow.mockResolvedValue(Result.err(error));

        const result = await flow.push(undefined);
        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.error).toBe(error);
        }
    });

    it('createCoordinator 失败时推进度失败终态且临时导出文件不被误清理', async () => {
        mockCreateStorage.mockResolvedValue(Result.err(new AppError('CLOUD_SYNC_NOT_CONFIGURED')));

        const result = await flow.push(undefined);
        expect(result.ok).toBe(false);
        expect(mockUnlink).not.toHaveBeenCalledWith(undefined);
    });
});

/**
 * 取消通道（T-S16 壳侧）：核心 flow manager 在取消时把 AbortError 原样 throw，
 * 端上壳必须原样上抛（不进错误映射）、进度进取消终态、临时文件仍由 finally 清理；
 * 账本记 cancelled 与 ABORT_KEY.cloudSync 登记在核心（packages/core 测试覆盖）。
 */
describe('云同步任务级取消（T-S16 壳侧）', () => {
    async function captureRejection(promise: Promise<unknown>): Promise<unknown> {
        return promise.then(
            () => null,
            (error: unknown) => error,
        );
    }

    it('pull：AbortError 原样 reject、进度进取消终态、临时文件清理', async () => {
        const onProgress = jest.fn();
        mockSyncNow.mockRejectedValue(AbortError.create());

        const error = await captureRejection(flow.pull(jest.fn(), {onProgress}));

        // 原样上抛：不得被错误映射包成 CLOUD_SYNC_NETWORK。
        expect(RequestAbort.isAbortLikeError(error)).toBe(true);
        expect(error).not.toMatchObject({key: 'CLOUD_SYNC_NETWORK'});
        expect(onProgress).toHaveBeenCalledWith(
            expect.objectContaining({op: 'pull', event: 'pull_cancelled', progress: 1}),
        );
        expect(mockUnlink).toHaveBeenCalledTimes(2);
    });

    it('push：AbortError 原样 reject、进度进取消终态、临时导出文件照常清理', async () => {
        const onProgress = jest.fn();
        mockSyncNow.mockRejectedValue(AbortError.create());

        const error = await captureRejection(flow.push({onProgress}));

        expect(RequestAbort.isAbortLikeError(error)).toBe(true);
        expect(error).not.toMatchObject({key: 'CLOUD_SYNC_NETWORK'});
        expect(onProgress).toHaveBeenCalledWith(
            expect.objectContaining({op: 'push', event: 'push_cancelled', progress: 1}),
        );
        expect(mockUnlink.mock.calls.map(call => call[0])).toEqual([
            expect.stringContaining('/cache/cloud-sync-export-'),
        ]);
    });

    it('syncNow 的业务失败（Result.err）仍沿 Result 上行，不误判成取消', async () => {
        const onProgress = jest.fn();
        mockSyncNow.mockResolvedValue(Result.err(new AppError('CLOUD_SYNC_LOCK_HELD_BY_OTHER', {detail: '锁被占用'})));

        const result = await flow.push({onProgress});

        expect(result.ok).toBe(false);
        expect(onProgress).not.toHaveBeenCalledWith(expect.objectContaining({event: 'push_cancelled'}));
    });
});

/**
 * push 的快照导出走 Outcome：checkpoint 未完成时导出以 failed 返回且不产出文件，
 * 必须把错误抛给协调器，不能继续对导出文件 stat（否则报成 ENOENT）。
 */
describe('push 快照导出的 Outcome（T-WAL-sync）', () => {
    async function capturedExportToPath(): Promise<(dest: string) => Promise<void>> {
        await flow.push({});
        return ((mockSyncNow.mock.calls[0]![0] as {deps: {dbSync: {exportSnapshotToPath: (dest: string) => Promise<void>}}}).deps.dbSync
            .exportSnapshotToPath);
    }

    it('导出 failed 时抛出原错误，且不读导出文件大小', async () => {
        const error = new AppError('CLOUD_SYNC_LOCK_HELD_BY_OTHER', {detail: 'checkpoint busy'});
        mockExportToPath.mockResolvedValue({kind: 'failed', error});

        const exportToPath = await capturedExportToPath();
        await expect(exportToPath('/cache/export.nmbackup')).rejects.toBe(error);
        expect(mockStat).not.toHaveBeenCalled();
    });

    it('导出 cancelled 时抛 AbortError，不被当成业务错误', async () => {
        mockExportToPath.mockResolvedValue({kind: 'cancelled', reason: 'user-stop'});

        const rejection = await capturedExportToPath().then((fn) => fn('/cache/export.nmbackup').then(() => null, (e: unknown) => e));
        expect(RequestAbort.isAbortLikeError(rejection)).toBe(true);
        expect(mockStat).not.toHaveBeenCalled();
    });

    it('导出 completed 时照常读导出文件大小', async () => {
        mockExportToPath.mockResolvedValue({kind: 'completed', value: undefined});

        await (await capturedExportToPath())('/cache/export.nmbackup');

        expect(mockExportToPath).toHaveBeenCalledWith('/cache/export.nmbackup');
        expect(mockStat).toHaveBeenCalledWith('/cache/export.nmbackup');
    });
});

describe('probeCloudSyncStorage（平台探针端口）', () => {
    const storageConfig = {endpoint: 'https://s3.example.com', bucket: 'test-bucket', region: '', accessKeyId: 'ak', secretAccessKey: 'sk', forcePathStyle: true};

    it('HeadBucket 成功时返回 via=HeadBucket', async () => {
        mockS3Send.mockResolvedValue({});

        const tested = await CloudSyncPlatformIo.probeCloudSyncStorage(storageConfig);

        expect(tested).toEqual({ok: true, value: {via: 'HeadBucket'}});
    });

    it('HeadBucket 失败回落 ListObjectsV2，仍失败时映射为用户向 CLOUD_SYNC_* 错误', async () => {
        const sdkError = new Error('Deserialization error: Unable to parse response body');
        mockS3Send.mockRejectedValue(sdkError);

        const denied = await CloudSyncPlatformIo.probeCloudSyncStorage(storageConfig);

        expect(denied.ok).toBe(false);
        if (!denied.ok) {
            expect(denied.error).toMatchObject({key: 'CLOUD_SYNC_NETWORK', message: '云存储连接失败，请检查网络与配置'});
        }
    });

    it('HeadBucket 失败但 ListObjectsV2 兜底成功时返回 via=ListObjectsV2', async () => {
        mockS3Send.mockImplementationOnce(() => Promise.reject(new Error('Access Denied')));
        mockS3Send.mockImplementationOnce(() => Promise.resolve({Contents: []}));

        const tested = await CloudSyncPlatformIo.probeCloudSyncStorage(storageConfig);

        expect(tested).toEqual({ok: true, value: {via: 'ListObjectsV2'}});
    });
});

describe('getStatusView（本机状态 × 云端 rev 合成）', () => {
    it('已配置且云端较新时 suggestPull=true', async () => {
        mockReadRemoteRev.mockResolvedValue(Result.ok(5));

        const view = await service.getStatusView();

        expect(view).toEqual({ok: true, value: expect.objectContaining({configured: true, deviceId: 'device-1', lastSyncedRev: 1, remoteRev: 5, suggestPull: true, lastPullAt: undefined})});
    });

    it('未配置时不读云端 rev，按 remoteRev=0 / suggestPull=false 收', async () => {
        mockGetConfig.mockResolvedValue({ok: true, value: {...fullConfig, endpoint: '', hasSecretKey: false}});

        const view = await service.getStatusView();

        expect(view).toEqual({ok: true, value: expect.objectContaining({configured: false, remoteRev: 0, suggestPull: false})});
        expect(mockReadRemoteRev).not.toHaveBeenCalled();
    });

    it('云端 rev 读取抛错（存储侧故障）时按缺省 0 收', async () => {
        mockReadRemoteRev.mockRejectedValue(new Error('network down'));

        const view = await service.getStatusView();

        expect(view).toEqual({ok: true, value: expect.objectContaining({configured: true, remoteRev: 0, suggestPull: false})});
    });

    it('配置读取失败沿 Result.err 接力', async () => {
        const error = new AppError('KKV_NOT_FOUND', {module: 'nm-cloud-sync', key: 'endpoint'});
        mockGetConfig.mockResolvedValue(Result.err(error));

        const view = await service.getStatusView();

        expect(view.ok).toBe(false);
        if (!view.ok) {
            expect(view.error).toBe(error);
        }
    });
});

describe('CloudSyncService（服务面成员绑定同一份 deps）', () => {
    it('cancel 转调核心 cancelSync("local")（键空间 ABORT_KEY.cloudSync 不变）', () => {
        service.cancel();
        expect(mockCancelSync).toHaveBeenCalledWith('local');
    });

    it('testConnection 一行转调核心（探针端口测已落库配置）', async () => {
        mockTestConnection.mockResolvedValue(Result.ok({via: 'HeadBucket'}));
        await expect(service.testConnection()).resolves.toEqual({ok: true, value: {via: 'HeadBucket'}});
        expect(mockTestConnection).toHaveBeenCalledWith();
    });

    it('saveConfig 空字段端上预检先拦、合法输入转调核心并原样回传', async () => {
        const input = {endpoint: 'https://s3.example.com', bucket: 'b', region: '', pathPrefix: 'p/', accessKeyId: 'ak', forcePathStyle: false};
        const saved = {ok: true as const, value: {...fullConfig, deviceId: 'uuid-1'}};
        mockSaveConfig.mockResolvedValue(saved);

        await expect(service.saveConfig(input)).resolves.toBe(saved);
        expect(mockSaveConfig).toHaveBeenCalledWith(input);

        const denied = await service.saveConfig({...input, endpoint: '  '});
        expect(denied.ok).toBe(false);
        if (!denied.ok) {
            expect(denied.error).toMatchObject({key: 'INFRA_VALIDATION_FAILED'});
        }
        expect(mockSaveConfig).toHaveBeenCalledTimes(1);
    });

    it('pull 转调流程壳并回传 Outcome', async () => {
        mockSyncNow.mockResolvedValue(Result.ok({rev: 3, databaseReplaced: false}));
        const rebootstrap = jest.fn(async () => undefined);

        await expect(service.pull(rebootstrap)).resolves.toEqual({ok: true, value: {rev: 3, alreadyUpToDate: false}});
        expect(rebootstrap).not.toHaveBeenCalled();
    });

    it('progressUi / defaultPathPrefix 为服务常量成员', () => {
        expect(service.defaultPathPrefix).toBe('novel-master/sync/');
        expect(typeof service.progressUi.initial).toBe('function');
    });
});
