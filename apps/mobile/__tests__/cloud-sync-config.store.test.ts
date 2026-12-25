/**
 * tests/G-2：云同步配置读写面真实单测（不 mock 被测模块）。
 *
 * R12 合并后配置存取真源在核心 config manager（desktop/mobile 各写一份的历史
 * 终结）；本文件把 KKV / SKSP 内存桩与探针桩逐名登记进核心登记表后取 `cloudSync`
 * 行（原 CloudSyncServiceFactory 随「不许工厂函数造对象」退役），锁三件事：
 * ①键面（KKV module / 13 个键 / SKSP ref / 默认前缀，红线 R1：与
 * mobile cloud-sync-config.service:142-158 迁移前逐字同值，本地常量锚定）；
 * ②核心语义（trim、前缀归一、UUIDv4 设备号、SK 只进 SKSP、校验失败不落盘、
 * SK 留空沿用已存密钥）；③探针端口收到的存储配置形状（原 buildS3StorageConfig
 * 的可观测等价物）。本机状态合成视图（getStatusView）见 cloud-sync.service.test.ts。
 */
import {AppError, Result} from '@novel-master/core/common';
import {ObjectStorageRegistry} from '@novel-master/core/driver/cloud-sync';
import type {CloudSyncConfigInput, CloudSyncConfig, CloudSyncStorageConfig, CloudSyncTestOutcome} from '@novel-master/core/model/cloud-sync';
import type {KkvService} from '@novel-master/core/service/kkv';
import {CoreServices} from '@novel-master/core/registry';
import type {CloudSyncService} from '@novel-master/core/service/cloud-sync';

// 键面锚定（红线 R1）：与核心 cloud-sync-config.manager.ts:22-41 逐字同值。
const CLOUD_SYNC_KKV_MODULE = 'nm-cloud-sync';
const CLOUD_SYNC_SECRET_REF = 'cloud-sync/s3-secret-key';
const DEFAULT_CLOUD_SYNC_PATH_PREFIX = 'novel-master/sync/';

class InMemoryKkv implements KkvService {
    private map = new Map<string, string>();

    private slot(module: string, key: string): string {
        return `${module}\u0000${key}`;
    }

    async listKeys(module: string): Promise<Result<string[], AppError>> {
        return Result.ok(
            [...this.map.keys()]
                .filter(slot => slot.startsWith(`${module}\u0000`))
                .map(slot => slot.slice(module.length + 1)),
        );
    }

    async get(module: string, key: string) {
        const value = this.map.get(this.slot(module, key));
        if (value === undefined) {
            return Result.err(new AppError('KKV_NOT_FOUND', {module, key}));
        }
        return Result.ok(value);
    }

    async set(module: string, key: string, value: string): Promise<Result<void, AppError>> {
        this.map.set(this.slot(module, key), value);
        return Result.ok(undefined);
    }

    async delete(module: string, key: string) {
        if (!this.map.delete(this.slot(module, key))) {
            return Result.err(new AppError('KKV_NOT_FOUND', {module, key}));
        }
        return Result.ok(undefined);
    }

    /** 直接注入原始字符串（构造损坏/部分缺失状态）。 */
    inject(module: string, key: string, value: string): void {
        this.map.set(this.slot(module, key), value);
    }

    raw(module: string, key: string): string | undefined {
        return this.map.get(this.slot(module, key));
    }
}

class InMemorySecretStore {
    private map = new Map<string, string>();

    async has(ref: string): Promise<boolean> {
        return this.map.has(ref);
    }

    async get(ref: string): Promise<string | null> {
        return this.map.get(ref) ?? null;
    }

    async set(ref: string, value: string): Promise<void> {
        this.map.set(ref, value);
    }

    async delete(ref: string): Promise<void> {
        this.map.delete(ref);
    }
}

function registerKkvManager(kkv: InMemoryKkv): void {
    // 存储守卫清偿后 config manager 经内部行 kkvManager 取件（KKV 仓储收进管理器层，
    // kkvService 外部行不再被本链路消费；行内 kkvRepository 事务外按 conn 现造）。
    // 假件逐名登记进内部行槽，短路掉真实仓储行（CoreServices.register 的类型面只认对外行，走 secretManager 同款转接）。
    (CoreServices as unknown as {register(name: string, value: unknown): void}).register('kkvManager', kkv);
}

function registerSecretManager(secretStore: InMemorySecretStore): void {
    const secretManager = {
        queryByRef: async (ref: string) => Result.ok(await secretStore.get(ref)),
        insertByRef: async (ref: string, plain: string) => {
            await secretStore.set(ref, plain);
            return Result.ok(undefined);
        },
        deleteByRefs: async (refs: readonly string[]) => {
            let deleted = 0;
            for (const ref of refs) {
                if (await secretStore.has(ref)) {
                    await secretStore.delete(ref);
                    deleted += 1;
                }
            }
            return Result.ok(deleted);
        },
    };
    (CoreServices as unknown as {register(name: string, value: unknown): void}).register('secretManager', secretManager);
}

function makeRuntime() {
    const kkv = new InMemoryKkv();
    const secretStore = new InMemorySecretStore();
    const probeCalls: CloudSyncStorageConfig[] = [];
    // 对象装配改道（原工厂直构）：假件逐名登记进核心登记表——kkvManager（内部行）/ secretManager
    // 两行 + ObjectStorageRegistry 存储驱动登记（cloudSyncStorage 条目随驱动整改退役），核心
    // cloudSync 行的 config manager 类内取值属性调用时现取。
    registerKkvManager(kkv);
    registerSecretManager(secretStore);
    ObjectStorageRegistry.register({
        name: 's3',
        // 本文件不触同步链路：createStorage 不会被调到（探针端口走 probeStorage）。
        createStorage: (() => {
            throw new Error('unexpected createStorage call');
        }) as never,
        probeStorage: async (config: CloudSyncStorageConfig) => {
            probeCalls.push(config);
            return Result.ok({via: 'HeadBucket'} as CloudSyncTestOutcome);
        },
    });
    const service: CloudSyncService = CoreServices.get('cloudSyncService');
    return {service, kkv, secretStore, probeCalls};
}

function validInput(): CloudSyncConfigInput {
    return {
        endpoint: ' https://s3.example.com ',
        bucket: ' my-bucket ',
        region: ' us-east-1 ',
        pathPrefix: 'backup',
        accessKeyId: ' AKID ',
        secretAccessKey: ' SK-plain ',
        forcePathStyle: true,
        deviceLabel: ' Pixel ',
    };
}

/** 错误通道迁移四期：读口已知失败沿 Result 上行；测试只走成功路径——err 直接炸出。 */
async function getConfigOrThrow(service: CloudSyncService): Promise<CloudSyncConfig> {
    const r = await service.getConfig();
    if (!r.ok) throw r.error;
    return r.value;
}

describe('云同步配置（核心 config manager 经服务直构）默认装载', () => {
    it('空 KKV 时 getConfig 返回默认值（前缀回默认、SK 未存、rev 归零）', async () => {
        const {service} = makeRuntime();
        const config = await getConfigOrThrow(service);
        expect(config).toEqual({
            endpoint: '',
            bucket: '',
            region: '',
            pathPrefix: DEFAULT_CLOUD_SYNC_PATH_PREFIX,
            accessKeyId: '',
            forcePathStyle: false,
            deviceId: '',
            deviceLabel: '',
            hasSecretKey: false,
            enabled: false,
            lastSyncedRev: 0,
            lastPullAt: '',
            lastPushAt: '',
            lastPullResult: '',
            lastPushResult: '',
        });
    });
});

describe('云同步配置 KKV 持久化往返', () => {
    it('saveConfig 写入后读回：trim、前缀归一化、SK 只进 secretStore、deviceId UUIDv4 且稳定', async () => {
        const {service, kkv, secretStore} = makeRuntime();
        const saved: CloudSyncConfig = await thenable(service.saveConfig(validInput()));
        expect(saved.endpoint).toBe('https://s3.example.com');
        expect(saved.bucket).toBe('my-bucket');
        expect(saved.region).toBe('us-east-1');
        expect(saved.pathPrefix).toBe('backup/');
        expect(saved.accessKeyId).toBe('AKID');
        expect(saved.forcePathStyle).toBe(true);
        expect(saved.deviceLabel).toBe('Pixel');
        expect(saved.hasSecretKey).toBe(true);
        expect(saved.deviceId).not.toBe('');
        expect(saved.deviceId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

        // SK 明文不落 KKV，只写 SKSP
        expect(await secretStore.get(CLOUD_SYNC_SECRET_REF)).toBe('SK-plain');
        for (const key of await thenable(kkv.listKeys(CLOUD_SYNC_KKV_MODULE))) {
            expect(await thenable(kkv.get(CLOUD_SYNC_KKV_MODULE, key))).not.toContain('SK-plain');
        }

        // 再次读回与首次返回一致，且 deviceId 稳定
        const again = await getConfigOrThrow(service);
        expect(again).toEqual(saved);
    });

    it('pathPrefix 为空回退默认前缀；已有 deviceId 复用不重新生成', async () => {
        const {service, kkv} = makeRuntime();
        kkv.inject(CLOUD_SYNC_KKV_MODULE, 'deviceId', 'dev-fixed');

        await thenable(service.saveConfig({...validInput(), pathPrefix: '   '}));
        const config = await getConfigOrThrow(service);
        expect(config.pathPrefix).toBe(DEFAULT_CLOUD_SYNC_PATH_PREFIX);
        expect(config.deviceId).toBe('dev-fixed');
    });

    it('键面逐字（红线 R1）：saveConfig 落盘的 KKV 键与 SKSP ref 与迁移前 mobile 字面量同值', async () => {
        const {service, kkv} = makeRuntime();
        await thenable(service.saveConfig(validInput()));
        // 13 个非密钥键（mobile 原 KEY_* 常量逐字；enabled 为 desktop 链路专属键，mobile 不触达写入面但 saveConfig 固定写 "true"）。
        expect(kkv.raw(CLOUD_SYNC_KKV_MODULE, 'endpoint')).toBe('https://s3.example.com');
        expect(kkv.raw(CLOUD_SYNC_KKV_MODULE, 'bucket')).toBe('my-bucket');
        expect(kkv.raw(CLOUD_SYNC_KKV_MODULE, 'region')).toBe('us-east-1');
        expect(kkv.raw(CLOUD_SYNC_KKV_MODULE, 'pathPrefix')).toBe('backup/');
        expect(kkv.raw(CLOUD_SYNC_KKV_MODULE, 'accessKeyId')).toBe('AKID');
        expect(kkv.raw(CLOUD_SYNC_KKV_MODULE, 'forcePathStyle')).toBe('true');
        expect(kkv.raw(CLOUD_SYNC_KKV_MODULE, 'deviceId')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
        expect(kkv.raw(CLOUD_SYNC_KKV_MODULE, 'deviceLabel')).toBe('Pixel');
        // 五个记账键留给核心 flow manager 写（pull/push 收口）；本文件只锚字面量载体存在性——
        // 经损坏注入路径验证解析回落（见容错组）。
        kkv.inject(CLOUD_SYNC_KKV_MODULE, 'lastSyncedRev', '42abc');
        kkv.inject(CLOUD_SYNC_KKV_MODULE, 'lastPullAt', '2026-08-30T01:00:00Z');
        kkv.inject(CLOUD_SYNC_KKV_MODULE, 'lastPushAt', '2026-08-31T01:00:00Z');
        kkv.inject(CLOUD_SYNC_KKV_MODULE, 'lastPullResult', 'success');
        kkv.inject(CLOUD_SYNC_KKV_MODULE, 'lastPushResult', 'success');
        const config = await getConfigOrThrow(service);
        expect(config.lastSyncedRev).toBe(42);
        expect(config.lastPullAt).toBe('2026-08-30T01:00:00Z');
        expect(config.lastPushAt).toBe('2026-08-31T01:00:00Z');
        expect(config.lastPullResult).toBe('success');
        expect(config.lastPushResult).toBe('success');
    });
});

describe('云同步配置容错', () => {
    it('损坏的 forcePathStyle / lastSyncedRev 字符串回退安全值', async () => {
        const {service, kkv} = makeRuntime();
        kkv.inject(CLOUD_SYNC_KKV_MODULE, 'forcePathStyle', 'garbage');
        kkv.inject(CLOUD_SYNC_KKV_MODULE, 'lastSyncedRev', 'not-a-number');

        const config = await getConfigOrThrow(service);
        expect(config.forcePathStyle).toBe(false);
        expect(config.lastSyncedRev).toBe(0);
    });

    it('forcePathStyle 接受 true/1；rev 解析取整数部分、负数归零', async () => {
        const {service, kkv} = makeRuntime();
        kkv.inject(CLOUD_SYNC_KKV_MODULE, 'forcePathStyle', '1');
        kkv.inject(CLOUD_SYNC_KKV_MODULE, 'lastSyncedRev', '42abc');

        expect((await getConfigOrThrow(service)).forcePathStyle).toBe(true);
        expect((await getConfigOrThrow(service)).lastSyncedRev).toBe(42);

        kkv.inject(CLOUD_SYNC_KKV_MODULE, 'lastSyncedRev', '-5');
        expect((await getConfigOrThrow(service)).lastSyncedRev).toBe(0);
    });

    it('字段部分缺失时逐字段回退', async () => {
        const {service, kkv} = makeRuntime();
        // 只有 endpoint，缺 bucket / accessKeyId / SK / deviceId
        kkv.inject(CLOUD_SYNC_KKV_MODULE, 'endpoint', 'https://s3.example.com');

        const config = await getConfigOrThrow(service);
        expect(config.endpoint).toBe('https://s3.example.com');
        expect(config.bucket).toBe('');
        expect(config.pathPrefix).toBe(DEFAULT_CLOUD_SYNC_PATH_PREFIX);
        expect(config.hasSecretKey).toBe(false);
    });

    it('KKV 非 NOT_FOUND 错误原样抛出（约定外失败透传，契约内失败走 Result.err）', async () => {
        const failing = {
            get: () => Promise.reject(new Error('disk on fire')),
        } as never;
        // 对象装配改道：坏 kkv 登记进 kkvManager 内部行槽后取 cloudSync 行（register 只盖同名，
        // config manager 类内取值属性调用时现取，读到本用例的坏件）。
        registerKkvManager(failing as unknown as InMemoryKkv);
        registerSecretManager(new InMemorySecretStore());
        ObjectStorageRegistry.register({
            name: 's3',
            createStorage: (() => {
                throw new Error('unexpected createStorage call');
            }) as never,
            probeStorage: async () => Result.ok({via: 'HeadBucket'} as CloudSyncTestOutcome),
        });
        const service: CloudSyncService = CoreServices.get('cloudSyncService');
        await expect(service.getConfig()).rejects.toMatchObject({
            name: 'Error',
            message: 'disk on fire',
        });
    });

    it('校验失败时不落任何 KKV / SKSP 写入（核心四项校验：endpoint/bucket/AK 非空 + SK 已存或新填）', async () => {
        const {service, kkv, secretStore} = makeRuntime();
        for (const patch of [
            {endpoint: ' '},
            {bucket: ' '},
            {accessKeyId: ' '},
            {secretAccessKey: ' '},
        ]) {
            const r = await service.saveConfig({...validInput(), ...patch});
            expect(r.ok).toBe(false);
            if (!r.ok) {
                expect(r.error).toMatchObject({key: 'CLI_INVALID_ARGUMENT'});
                expect((r.error.details as {detail?: string}).detail).toMatch(/不能为空/);
            }
        }
        expect(await thenable(kkv.listKeys(CLOUD_SYNC_KKV_MODULE))).toEqual([]);
        expect(await secretStore.has(CLOUD_SYNC_SECRET_REF)).toBe(false);
    });

    it('SK 留空且已存密钥时沿用已存密钥（核心口径）；从未存过才拦', async () => {
        const {service, secretStore} = makeRuntime();
        await thenable(service.saveConfig(validInput()));
        const kept = await service.saveConfig({...validInput(), secretAccessKey: undefined});
        expect(kept.ok).toBe(true);
        expect(await secretStore.get(CLOUD_SYNC_SECRET_REF)).toBe('SK-plain');

        const fresh = makeRuntime();
        const denied = await fresh.service.saveConfig({...validInput(), secretAccessKey: undefined});
        expect(denied.ok).toBe(false);
    });

    it('deviceLabel 空白时核心 saveConfig 归一为空串覆写（R12 合并语义，旧「不写键」行为随迁终结）', async () => {
        const {service, kkv} = makeRuntime();
        await thenable(service.saveConfig({...validInput(), deviceLabel: '   '}));
        expect(kkv.raw(CLOUD_SYNC_KKV_MODULE, 'deviceLabel')).toBe('');
    });
});

describe('云同步探针端口的存储配置形状（原 buildS3StorageConfig 可观测等价物）', () => {
    it('未配置完整时探针不被调用，沿 CLOUD_SYNC_NOT_CONFIGURED 收', async () => {
        const {service, probeCalls} = makeRuntime();
        const denied = await service.testConnection();
        expect(denied.ok).toBe(false);
        expect(probeCalls).toEqual([]);
    });

    it('已存配置组装存储配置，SK 从 SKSP 读取', async () => {
        const {service, probeCalls} = makeRuntime();
        await thenable(service.saveConfig(validInput()));

        const tested = await service.testConnection();
        expect(tested).toEqual({ok: true, value: {via: 'HeadBucket'}});
        expect(probeCalls).toEqual([
            {endpoint: 'https://s3.example.com', bucket: 'my-bucket', region: 'us-east-1', accessKeyId: 'AKID', secretAccessKey: 'SK-plain', forcePathStyle: true},
        ]);
    });
});

/** Result 直返的小 helper：断言面写成 `await thenable(promise)`，err 已在 thenable 内炸出。 */
async function thenable<T, E>(promise: Promise<Result<T, E>>): Promise<T> {
    const r = await promise;
    if (!r.ok) throw r.error;
    return r.value;
}
