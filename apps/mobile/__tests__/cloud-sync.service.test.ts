import {AppError, Result} from "@novel-master/core/common";
import {RequestAbort} from '@novel-master/core/common';
import {ABORT_KEY} from '@novel-master/core/model/abort';
import {AbortError} from '@novel-master/core/common';
import {AbortRegistryFactory} from '@novel-master/core/factory';
import {createCloudSyncFlow} from '@/lib/service/cloud-sync/impl/cloud-sync-coordinator';
import {createCloudSyncService} from '@/lib/service/cloud-sync/impl/cloud-sync.service';
import type {CloudSyncServiceDeps} from '@/lib/service/cloud-sync/port/cloud-sync.port';
import {maintenanceBusy} from '@/lib/logic/storage/db-maintenance-busy';

const mockGetConfig = jest.fn();
const mockGetLocalStatus = jest.fn();
const mockPatchLocalStatus = jest.fn();
const mockSetConfig = jest.fn();
const mockBuildS3Config = jest.fn();
const mockCreateS3Storage = jest.fn();
const mockExportToPath = jest.fn();
const mockImportFromBytes = jest.fn();
const mockImportFromPath = jest.fn();
const mockImportInvalidatedRuntime = jest.fn();
const mockAgentActive = jest.fn();
const mockCoordinatorPull = jest.fn();
const mockCoordinatorPush = jest.fn();
const mockHeadBucket = jest.fn();
const mockListObjects = jest.fn();
const mockUnlink = jest.fn();
const mockReadFile = jest.fn();
const mockStat = jest.fn();

// 流程工厂创建时调 createCloudSyncConfigStore(deps) 捕获依赖；把 storeDeps
// 原样作为首参回传给各 mock（patchLocalStatus 在调用时刻读 storeDeps.kkv，即
// 当时的条目值），保住「记账必须落在换代后的 kkv 上」的实参身份断言。
jest.mock('@/lib/service/cloud-sync/impl/cloud-sync-config.service', () => ({
    createCloudSyncConfigStore: (storeDeps: unknown) => ({
        get: () => mockGetConfig(storeDeps),
        getLocalStatus: () => mockGetLocalStatus(storeDeps),
        patchLocalStatus: (patch: unknown) => mockPatchLocalStatus((storeDeps as {kkv: unknown}).kkv, patch),
        buildS3StorageConfig: (overrides?: unknown) => mockBuildS3Config(storeDeps, overrides),
        set: (input: unknown) => mockSetConfig(storeDeps, input),
    }),
}));

jest.mock('@novel-master/cloud-sync-driver-s3', () => ({
    S3ObjectStorage: {
        create: (...args: unknown[]) => mockCreateS3Storage(...args),
    },
}));

jest.mock('@novel-master/core/service/cloud-sync', () => {
    const actual = jest.requireActual('@novel-master/core/service/cloud-sync');
    return {
        ...actual,
        cloudSyncService: {
            ...actual.cloudSyncService,
            syncNow: (request: {kind: 'pull' | 'push'}) =>
                request.kind === 'pull' ? mockCoordinatorPull(request) : mockCoordinatorPush(request),
        },
    };
});

jest.mock('@aws-sdk/client-s3', () => ({
    S3Client: jest.fn().mockImplementation(() => ({
        send: (command: {constructor: {name: string}}) => {
            if (command.constructor.name === 'HeadBucketCommand') {
                return mockHeadBucket();
            }
            if (command.constructor.name === 'ListObjectsV2Command') {
                return mockListObjects();
            }
            return Promise.resolve({});
        },
    })),
    HeadBucketCommand: class HeadBucketCommand {},
    ListObjectsV2Command: class ListObjectsV2Command {},
}));

jest.mock('@/lib/manager/agent-activity', () => ({
    agentActivity: {isActive: () => mockAgentActive()},
}));

jest.mock('react-native-blob-util', () => ({
    __esModule: true,
    default: {
        fs: {
            dirs: {CacheDir: '/cache'},
            unlink: (...args: unknown[]) => mockUnlink(...args),
            readFile: (...args: unknown[]) => mockReadFile(...args),
            stat: (...args: unknown[]) => mockStat(...args),
        },
    },
}));

// kkv 用可换代的 getter 槽：模拟登记表条目的懒解析——onRebootstrap 表达「重建完成」
// 后把槽换成新代（生产里由 Services.install 重灌条目达成），此后 deps.kkv 读到的
// 一律是新代；探针钉住旧代对象本身，换代与否互不误伤。
const initialKkv = {};
let currentKkv: unknown = initialKkv;
const deps = {
    get kkv() {
        return currentKkv;
    },
    secretStore: {
        get: jest.fn(),
        set: jest.fn(),
        has: jest.fn(),
        delete: jest.fn(),
    },
    conn: {},
    // 泛化取消注册表（signal-abort-scope Step 11）：云同步任务级 scope 登记处。
    abortRegistry: AbortRegistryFactory.create(),
    // db-backup 已改成登记行实例经 deps 注入（cloudSync 行 pick('dbBackup')）：
    // 直传字面量假件，不再 mock storage 域 impl 模块。
    dbBackup: {
        exportToPath: (...args: unknown[]) => mockExportToPath(...args),
        importFromBytes: (...args: unknown[]) => mockImportFromBytes(...args),
        importFromPath: (...args: unknown[]) => mockImportFromPath(...args),
        importInvalidatedRuntime: (error: unknown) => mockImportInvalidatedRuntime(error),
    },
} as unknown as CloudSyncServiceDeps;

// 流程工厂无自有实例状态（互斥旗标是模块级 syncBusy），整文件共用一个实例。
const flow = createCloudSyncFlow(deps);

const storage = {
    head: jest.fn(),
    get: jest.fn(),
    put: jest.fn(),
};

beforeEach(() => {
    jest.clearAllMocks();
    // 换代槽复位：上一用例的换代不能漏进下一用例（与 clearAllMocks 同级防线）。
    currentKkv = initialKkv;
    mockAgentActive.mockReturnValue(false);
    mockGetConfig.mockResolvedValue({
        ok: true,
        value: {
            endpoint: 'https://s3.example.com',
        bucket: 'test-bucket',
        region: '',
        pathPrefix: 'novel-master/sync/',
        accessKeyId: 'ak',
        forcePathStyle: true,
        deviceId: 'device-1',
        secretKeySet: true,
        },
    });
    mockGetLocalStatus.mockResolvedValue({
        ok: true,
        value: {
            configured: true,
            deviceId: 'device-1',
            lastSyncedRev: 1,
        },
    });
    mockBuildS3Config.mockResolvedValue({
        ok: true,
        value: {
            endpoint: 'https://s3.example.com',
        bucket: 'test-bucket',
        region: '',
        accessKeyId: 'ak',
        secretAccessKey: 'sk',
        forcePathStyle: true,
        },
    });
    mockCreateS3Storage.mockReturnValue(storage);
    // clearAllMocks 只清调用记录、**不清实现**；pullCloudSync 里那条「拿旧代 kkv
    // 记账就抛 CONNECTION_CLOSED」的探针必须在这里复位，否则会漏给后续用例。
    mockPatchLocalStatus.mockResolvedValue(undefined);
    mockUnlink.mockResolvedValue(undefined);
    mockReadFile.mockResolvedValue('AA==');
    mockStat.mockResolvedValue({size: 2});
    mockHeadBucket.mockResolvedValue({});
    mockListObjects.mockResolvedValue({Contents: []});
    storage.head.mockResolvedValue({exists: false});
});

describe('computeSha256Hex', () => {
    it('空输入返回已知哈希（经协调器依赖注入的 computeSha256Hex 调用）', async () => {
        mockCoordinatorPush.mockResolvedValue(Result.ok({rev: 2}));
        await flow.push({});
        const {deps} = mockCoordinatorPush.mock.calls[0]![0] as {deps: {computeSha256Hex: (bytes: Uint8Array) => string}};
        const {computeSha256Hex} = deps;
        expect(computeSha256Hex(new Uint8Array())).toBe(
            'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
        );
    });
});

describe('testCloudSyncConnection', () => {
    it('HeadBucket 成功时不抛错', async () => {
        await expect(flow.testConnection()).resolves.toEqual({
            ok: true,
            value: undefined,
        });
        expect(mockHeadBucket).toHaveBeenCalled();
    });

    it('SDK 抛出 Deserialization error 时 reject 为用户向中文 message', async () => {
        const sdkError = new Error(
            'Deserialization error: Unable to parse response body',
        );
        mockHeadBucket.mockRejectedValue(sdkError);
        mockListObjects.mockRejectedValue(sdkError);

        await expect(flow.testConnection()).rejects.toMatchObject({
            key: 'CLOUD_SYNC_NETWORK',
            message: '云存储连接失败，请检查网络与配置',
        });
    });
});

describe('pullCloudSync', () => {
    // 「换代后的新代 kkv」的可观测替身：pull 换库后必须先等重建完成，
    // 且记账必须落在重建完成后的新代 kkv 上（deps 懒解析此刻读到的就是它）。
    const freshKkv = {id: 'fresh'} as never;

    afterEach(() => {
        // 兜底清位：maintenanceBusyCount 是进程级模块变量，任何用例泄漏都会
        // 连带把同文件后续用例（乃至同进程其它套件）全判红。
        while (maintenanceBusy.isBusy()) {
            maintenanceBusy.release();
        }
    });

    it('拉取换代成功时先 onRebootstrap 再用新代 kkv 记账', async () => {
        mockCoordinatorPull.mockResolvedValue(Result.ok({rev: 3, databaseReplaced: true}));
        const order: string[] = [];
        const rebootstrap = jest.fn(async () => {
            order.push('rebootstrap');
            currentKkv = freshKkv;
        });
        // 「旧代连接已被换库关掉」的探针：拿它记账必抛
        // CONNECTION_CLOSED（这正是 S-CS-01 的 P0 正身）。写成实现而不是
        // 只比对实参身份，回退到旧代 kkv 会直接让本条 reject，而不是假绿。
        mockPatchLocalStatus.mockImplementation((rt: unknown) => {
            if (rt === initialKkv) {
                return Promise.reject(new Error('CONNECTION_CLOSED'));
            }
            order.push('patch');
            return Promise.resolve();
        });

        const result = await flow.pull(rebootstrap);

        expect(result).toEqual({ok: true, value: {rev: 3, alreadyUpToDate: false}});
        // checkpoint 由 service 注入，coordinator 在真实阶段边界调它（T-S16）。
        expect(mockCoordinatorPull).toHaveBeenCalledWith(
            expect.objectContaining({
                kind: 'pull',
                options: expect.objectContaining({
                    lastSyncedRev: 1,
                    checkpoint: expect.any(Function),
                }),
            }),
        );
        expect(rebootstrap).toHaveBeenCalledTimes(1);
        expect(order).toEqual(['rebootstrap', 'patch']);
        // 记账必须落在新代 kkv 上（懒解析已换代）。
        expect(mockPatchLocalStatus).toHaveBeenCalledWith(
            freshKkv,
            expect.objectContaining({
                lastSyncedRev: 3,
                lastPullResult: 'success',
            }),
        );
        expect(mockPatchLocalStatus).not.toHaveBeenCalledWith(
            initialKkv,
            expect.anything(),
        );
        expect(mockImportFromBytes).not.toHaveBeenCalled();
    });

    it('databaseReplaced=false 时不调用 onRebootstrap 且记账走当前持有的 kkv', async () => {
        // S-CS-16：这条分支不换代（库没换、连接没关），记账直接走当前持有的 kkv。
        mockCoordinatorPull.mockResolvedValue(Result.ok({rev: 3, databaseReplaced: false}));
        const rebootstrap = jest.fn(async () => {
            currentKkv = freshKkv;
        });

        const result = await flow.pull(rebootstrap);

        expect(result).toEqual({ok: true, value: {rev: 3, alreadyUpToDate: false}});
        expect(rebootstrap).not.toHaveBeenCalled();
        expect(mockPatchLocalStatus).toHaveBeenCalledWith(
            deps.kkv,
            expect.objectContaining({lastPullResult: 'already_up_to_date'}),
        );
    });

    it('ALREADY_UP_TO_DATE 时不调用 onRebootstrap 且记账走当前持有的 kkv', async () => {
        // coordinator 的业务失败沿 Result 回传（错误通道迁移四期）：不 reject。
        mockCoordinatorPull.mockResolvedValue(
            Result.err(new AppError('CLOUD_SYNC_ALREADY_UP_TO_DATE', {detail: '本地已是最新，无需拉取'})),
        );
        const rebootstrap = jest.fn(async () => {
            currentKkv = freshKkv;
        });

        const result = await flow.pull(rebootstrap);

        expect(result).toEqual({ok: true, value: {rev: 1, alreadyUpToDate: true}});
        expect(rebootstrap).not.toHaveBeenCalled();
        expect(mockPatchLocalStatus).toHaveBeenCalledWith(
            deps.kkv,
            expect.objectContaining({lastPullResult: 'already_up_to_date'}),
        );
    });

    it('catch 分支在 pull 已换代时先重建再用新代 kkv 记账', async () => {
        // error-matrix-final R2：换代失败沿 DB_BACKUP_REPLACE_INCOMPLETE key 识别（异常哨兵退役）。
        mockCoordinatorPull.mockRejectedValue(
            new AppError('DB_BACKUP_REPLACE_INCOMPLETE', {
                reason: '服务商配置未能恢复',
                providerTablesRestored: false,
            }),
        );
        const rebootstrap = jest.fn(async () => {
            currentKkv = freshKkv;
        });

        const failed = await flow.pull(rebootstrap);
        expect(failed.ok).toBe(false);

        // mobile 的 runtime 是 React state、没有懒建自愈 ⇒ 不补这条，一次失败 pull
        // 之后整个 App 会带着已关连接跑到用户手动重启。
        expect(rebootstrap).toHaveBeenCalledTimes(1);
        expect(mockPatchLocalStatus).toHaveBeenCalledWith(
            freshKkv,
            expect.objectContaining({lastPullResult: 'error'}),
        );
    });

    it('未配置时抛 NOT_CONFIGURED', async () => {
        mockGetLocalStatus.mockResolvedValue({
            ok: true,
            value: {
                configured: false,
                deviceId: '',
                lastSyncedRev: 0,
            },
        });

        const denied = await flow.pull(jest.fn(async () => undefined));
        expect(denied.ok).toBe(false);
        if (!denied.ok) {
            expect(denied.error).toMatchObject({key: 'CLOUD_SYNC_NOT_CONFIGURED'});
        }
    });

    it('createCoordinator 抛错时 reject 且 maintenanceBusy.isBusy() 回到 false', async () => {
        // S-CS-04 主断言（必红→必绿）：acquire 令牌之后到 try 之间原本有一段
        // 可抛代码（createCoordinator），它一抛 finally 就不执行 ⇒
        // maintenanceBusyCount 永久 +1 ⇒ 消息解压 / blob 归一两个后台循环在本进程
        // 剩余生命周期内全部停摆，而用户侧零报错。
        // 反向断言：调用前先确认计数是干净的——否则本条的 `=== false` 会恒红，
        // 而上一条若把它配平了，本条的「泄漏」就观测不到。
        expect(maintenanceBusy.isBusy()).toBe(false);
        mockBuildS3Config.mockResolvedValue({
            ok: false,
            error: new Error('请先完成云存储配置'),
        });

        const deniedCoordinator = await flow.pull(jest.fn(async () => undefined));
        expect(deniedCoordinator.ok).toBe(false);

        expect(maintenanceBusy.isBusy()).toBe(false);
        // `!= null` 守卫的唯一钉点：createCoordinator 失败时两个临时路径都还是
        // undefined，unlink 绝不能以 undefined 被调用（同步抛 TypeError 会用
        // 一个新错盖掉原始错，把「配置不全」报成「临时文件清理失败」）。
        expect(mockUnlink).not.toHaveBeenCalledWith(undefined);
        // 弱断言：错因是配置没填全，与网络毫无关系；兜底分支会把它误报成
        // 「请检查网络」这种误导引导。
        const deniedAgain = await flow.pull(jest.fn(async () => undefined));
        if (!deniedAgain.ok) {
            expect(String(deniedAgain.error)).not.toMatch(/网络/);
        }
    });

    it('coordinator.pull 失败时两个临时文件都被清理且参数为完整路径', async () => {
        mockCoordinatorPull.mockResolvedValue(Result.err(new Error('快照校验失败')));
        const rebootstrap = jest.fn(async () => {
            currentKkv = freshKkv;
        });

        const failed = await flow.pull(rebootstrap);
        expect(failed.ok).toBe(false);

        expect(mockUnlink).toHaveBeenCalledTimes(2);
        const unlinkedArgs = mockUnlink.mock.calls.map(call => call[0]);
        for (const arg of unlinkedArgs) {
            expect(typeof arg).toBe('string');
            expect(String(arg)).toContain('/cache/cloud-sync-');
        }
    });
});

describe('pushCloudSync', () => {
    it('推送成功时更新 lastSyncedRev', async () => {
        mockCoordinatorPush.mockResolvedValue(Result.ok({rev: 2}));

        const result = await flow.push(undefined);

        expect(result).toEqual({ok: true, value: {rev: 2}});
        expect(mockCoordinatorPush).toHaveBeenCalledWith(
            expect.objectContaining({
                kind: 'push',
                options: expect.objectContaining({
                    lastSyncedRev: 1,
                    forceOverwriteRemote: undefined,
                    checkpoint: expect.any(Function),
                }),
            }),
        );
        expect(mockPatchLocalStatus).toHaveBeenCalledWith(
            deps.kkv,
            expect.objectContaining({
                lastSyncedRev: 2,
                lastPushResult: 'success',
            }),
        );
    });

    it('NEED_PULL_FIRST 时沿 Result.err 上行', async () => {
        // coordinator 的业务失败沿 Result 回传（错误通道迁移四期）：不 reject。
        mockCoordinatorPush.mockResolvedValue(
            Result.err(new AppError('CLOUD_SYNC_NEED_PULL_FIRST', {detail: '云端有更新，请先拉取'})),
        );

        const result = await flow.push(undefined);
        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.error).toMatchObject({key: 'CLOUD_SYNC_NEED_PULL_FIRST'});
        }
        expect(mockPatchLocalStatus).toHaveBeenCalledWith(
            deps.kkv,
            expect.objectContaining({lastPushResult: 'error'}),
        );
    });
});

/**
 * T-S16：移动云同步任务级取消。
 *
 * 取消经 `deps.abortRegistry.abort(ABORT_KEY.cloudSync('local'))` 派发；
 * 协调器在下一个真实阶段边界抛 AbortError，service 出口**原样上抛**——
 * 账本记 cancelled、进度走取消终态、临时文件仍由 finally 清理。
 */
describe('云同步任务级取消（T-S16）', () => {
    const cancelKey = ABORT_KEY.cloudSync('local');

    async function captureRejection(promise: Promise<unknown>): Promise<unknown> {
        return promise.then(
            () => null,
            (error: unknown) => error,
        );
    }

    it('pull：异步段 abort 后 promise 以 AbortError 原样 reject、账本记 cancelled、进度进终态', async () => {
        const onProgress = jest.fn();
        mockCoordinatorPull.mockImplementation(async (request: {options: {checkpoint?: () => unknown}}) => {
            // 协调器在真实阶段边界命中：先由用户取消，再问 checkpoint。
            deps.abortRegistry.abort(cancelKey);
            expect(request.options.checkpoint?.()).toEqual({kind: 'cancelled', reason: 'user-stop'});
            throw AbortError.create();
        });

        const error = await captureRejection(flow.pull(jest.fn(), {onProgress}));

        // 原样上抛：不得被 mapCloudSyncSdkError 包成 CLOUD_SYNC_NETWORK。
        expect(RequestAbort.isAbortLikeError(error)).toBe(true);
        expect(error).not.toMatchObject({key: 'CLOUD_SYNC_NETWORK'});
        expect(mockPatchLocalStatus).toHaveBeenCalledWith(
            deps.kkv,
            expect.objectContaining({lastPullResult: 'cancelled'}),
        );
        expect(mockPatchLocalStatus).not.toHaveBeenCalledWith(
            deps.kkv,
            expect.objectContaining({lastPullResult: 'error'}),
        );
        expect(onProgress).toHaveBeenCalledWith(
            expect.objectContaining({op: 'pull', event: 'pull_cancelled', progress: 1}),
        );
        // finally 反注册：任务结束后 key 不残留。
        expect(deps.abortRegistry.has(cancelKey)).toBe(false);
    });

    it('push：异步段 abort 后同上，且临时导出文件照常清理', async () => {
        const onProgress = jest.fn();
        mockCoordinatorPush.mockImplementation(async (request: {options: {checkpoint?: () => unknown}}) => {
            deps.abortRegistry.abort(cancelKey, 'timeout');
            expect(request.options.checkpoint?.()).toEqual({kind: 'cancelled', reason: 'timeout'});
            throw AbortError.create();
        });

        const error = await captureRejection(flow.push({onProgress}));

        expect(RequestAbort.isAbortLikeError(error)).toBe(true);
        expect(error).not.toMatchObject({key: 'CLOUD_SYNC_NETWORK'});
        expect(mockPatchLocalStatus).toHaveBeenCalledWith(
            deps.kkv,
            expect.objectContaining({lastPushResult: 'cancelled'}),
        );
        expect(mockPatchLocalStatus).not.toHaveBeenCalledWith(
            deps.kkv,
            expect.objectContaining({lastPushResult: 'error'}),
        );
        expect(onProgress).toHaveBeenCalledWith(
            expect.objectContaining({op: 'push', event: 'push_cancelled', progress: 1}),
        );
        expect(mockUnlink.mock.calls.map(call => call[0])).toEqual([
            expect.stringContaining('/cache/cloud-sync-export-'),
        ]);
        expect(deps.abortRegistry.has(cancelKey)).toBe(false);
    });

    it('coordinator 的业务失败（Result.err）仍沿 Result 上行，不误判成取消', async () => {
        const onProgress = jest.fn();
        mockCoordinatorPush.mockResolvedValue(Result.err(new AppError('CLOUD_SYNC_LOCK_HELD_BY_OTHER', {detail: '锁被占用'})));

        const result = await flow.push({onProgress});

        expect(result.ok).toBe(false);
        expect(mockPatchLocalStatus).toHaveBeenCalledWith(
            deps.kkv,
            expect.objectContaining({lastPushResult: 'error'}),
        );
        expect(onProgress).not.toHaveBeenCalledWith(expect.objectContaining({event: 'push_cancelled'}));
    });
});

/**
 * push 的快照导出走 Outcome：checkpoint 未完成时导出以 failed 返回且不产出文件，
 * 必须把错误抛给协调器，不能继续对导出文件 stat（否则报成 ENOENT）。
 */
describe('push 快照导出的 Outcome（T-WAL-sync）', () => {
    async function capturedExportToPath(): Promise<(dest: string) => Promise<void>> {
        mockCoordinatorPush.mockResolvedValue(Result.ok({rev: 2}));
        const onProgress = jest.fn();
        await flow.push({onProgress});
        return ((mockCoordinatorPush.mock.calls[0]![0] as {deps: {dbSync: {exportSnapshotToPath: (dest: string) => Promise<void>}}}).deps.dbSync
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

describe('createCloudSyncService', () => {
    it('成员绑定同一份 deps：取消派发 cloudSync("local")，testConnection / pull 把入参转给流程', async () => {
        const service = createCloudSyncService(deps);
        const abort = jest.spyOn(deps.abortRegistry, 'abort');

        service.cancel();
        expect(abort).toHaveBeenCalledWith(ABORT_KEY.cloudSync('local'));

        const input = {endpoint: 'https://s3.example.com'} as never;
        await service.testConnection(input);
        expect(mockBuildS3Config).toHaveBeenCalledWith(deps, input);

        const rebootstrap = jest.fn(async () => undefined);
        mockCoordinatorPull.mockResolvedValue(Result.ok({rev: 3, databaseReplaced: false}));
        await expect(service.pull(rebootstrap)).resolves.toEqual({ok: true, value: {rev: 3, alreadyUpToDate: false}});
        expect(rebootstrap).not.toHaveBeenCalled();
        expect(mockPatchLocalStatus).toHaveBeenCalledWith(deps.kkv, expect.objectContaining({lastPullResult: 'already_up_to_date'}));
    });
});
