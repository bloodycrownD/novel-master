/**
 * tests/G-2：cloud-sync-config.store 真实单测（不 mock 被测模块）。
 *
 * 本实现 KKV 各字段以纯字符串存储（无 JSON 编码），「损坏 JSON 容错」体现为
 * 损坏的布尔/rev 字符串与缺失 key 的回退行为；与 cloud-sync.service 的非 mock
 * 集成用例见 cloud-sync-config.service.integration.test.ts。
 */
import {AppError, Result} from '@novel-master/core/common';
import type {CloudSyncConfigInput} from '@novel-master/core/driver/cloud-sync';
import type {KkvService} from '@novel-master/core/service/kkv';
import {CLOUD_SYNC_KKV_MODULE, CLOUD_SYNC_SECRET_REF, DEFAULT_CLOUD_SYNC_PATH_PREFIX, createCloudSyncConfigStore, type CloudSyncConfigDeps} from '@/lib/service/cloud-sync/impl/cloud-sync-config.service';

class InMemoryKkv implements KkvService {
    private map = new Map<string, string>();

    private slot(module: string, key: string): string {
        return `${module}\u0000${key}`;
    }

    async listKeys(module: string): Promise<string[]> {
        return [...this.map.keys()]
            .filter(slot => slot.startsWith(`${module}\u0000`))
            .map(slot => slot.slice(module.length + 1));
    }

    async get(module: string, key: string) {
        const value = this.map.get(this.slot(module, key));
        if (value === undefined) {
            return Result.err(
                new AppError('KKV_NOT_FOUND', {
                    detail: `KKV key not found: ${module}/${key}`,
                }),
            );
        }
        return Result.ok(value);
    }

    async set(module: string, key: string, value: string): Promise<void> {
        this.map.set(this.slot(module, key), value);
    }

    async delete(module: string, key: string) {
        if (!this.map.delete(this.slot(module, key))) {
            return Result.err(
                new AppError('KKV_NOT_FOUND', {
                    detail: `KKV key not found: ${module}/${key}`,
                }),
            );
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

function makeRuntime() {
    const kkv = new InMemoryKkv();
    const secretStore = new InMemorySecretStore();
    const runtime = {kkv, secretStore} as unknown as CloudSyncConfigDeps;
    return {runtime, kkv, secretStore};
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
async function getConfigOrThrow(rt: CloudSyncConfigDeps) {
    const r = await createCloudSyncConfigStore(rt).get();
    if (!r.ok) throw r.error;
    return r.value;
}

async function getLocalStatusOrThrow(rt: CloudSyncConfigDeps) {
    const r = await createCloudSyncConfigStore(rt).getLocalStatus();
    if (!r.ok) throw r.error;
    return r.value;
}

describe('cloud-sync-config.store 默认配置装载', () => {
    it('空 KKV 时 getCloudSyncConfig 返回默认值', async () => {
        const {runtime} = makeRuntime();
        const config = await getConfigOrThrow(runtime);
        expect(config).toEqual({
            endpoint: '',
            bucket: '',
            region: '',
            pathPrefix: DEFAULT_CLOUD_SYNC_PATH_PREFIX,
            accessKeyId: '',
            forcePathStyle: false,
            deviceId: '',
            deviceLabel: undefined,
            secretKeySet: false,
        });
    });

    it('空 KKV 时 getCloudSyncLocalStatus 未配置且 rev 归零', async () => {
        const {runtime} = makeRuntime();
        const status = await getLocalStatusOrThrow(runtime);
        expect(status.configured).toBe(false);
        expect(status.deviceId).toBe('');
        expect(status.lastSyncedRev).toBe(0);
        expect(status.lastPullAt).toBeUndefined();
        expect(status.lastPushAt).toBeUndefined();
    });
});

describe('cloud-sync-config.store KKV 持久化往返', () => {
    it('setCloudSyncConfig 写入后读回：trim、前缀归一化、SK 只进 secretStore', async () => {
        const {runtime, kkv, secretStore} = makeRuntime();
        const setResult = await createCloudSyncConfigStore(runtime).set(validInput());
        if (!setResult.ok) throw setResult.error;
        // setConfig 返回通道与 desktop 对齐（void）；写后状态经 getCloudSyncConfig 读回。
        const config = await getConfigOrThrow(runtime);

        expect(config).toEqual({
            endpoint: 'https://s3.example.com',
            bucket: 'my-bucket',
            region: 'us-east-1',
            pathPrefix: 'backup/',
            accessKeyId: 'AKID',
            forcePathStyle: true,
            deviceId: config.deviceId,
            deviceLabel: 'Pixel',
            secretKeySet: true,
        });
        expect(config.deviceId).not.toBe('');

        // SK 明文不落 KKV，只写 SKSP
        expect(await secretStore.get(CLOUD_SYNC_SECRET_REF)).toBe('SK-plain');
        for (const key of await kkv.listKeys(CLOUD_SYNC_KKV_MODULE)) {
            expect(await kkv.get(CLOUD_SYNC_KKV_MODULE, key)).not.toContain(
                'SK-plain',
            );
        }

        // 再次读回与首次返回一致，且 deviceId 稳定
        const again = await getConfigOrThrow(runtime);
        expect(again).toEqual(config);
    });

    it('pathPrefix 为空回退默认前缀；已有 deviceId 复用不重新生成', async () => {
        const {runtime, kkv} = makeRuntime();
        kkv.inject(CLOUD_SYNC_KKV_MODULE, 'deviceId', 'dev-fixed');

        const setResult = await createCloudSyncConfigStore(runtime).set({
            ...validInput(),
            pathPrefix: '   ',
        });
        if (!setResult.ok) throw setResult.error;
        const config = await getConfigOrThrow(runtime);
        expect(config.pathPrefix).toBe(DEFAULT_CLOUD_SYNC_PATH_PREFIX);
        expect(config.deviceId).toBe('dev-fixed');
    });

    it('patchCloudSyncLocalStatus 写入后 getCloudSyncLocalStatus 读回', async () => {
        const {runtime} = makeRuntime();
        await createCloudSyncConfigStore(runtime).patchLocalStatus({
            lastSyncedRev: 7,
            lastPullAt: '2026-08-30T01:00:00Z',
            lastPullResult: 'success',
        });
        const status = await getLocalStatusOrThrow(runtime);
        expect(status.lastSyncedRev).toBe(7);
        expect(status.lastPullAt).toBe('2026-08-30T01:00:00Z');
        expect(status.lastPullResult).toBe('success');
        expect(status.lastPushAt).toBeUndefined();
    });

    it('配置完整时 configured 为 true', async () => {
        const {runtime} = makeRuntime();
        await createCloudSyncConfigStore(runtime).set(validInput());
        const status = await getLocalStatusOrThrow(runtime);
        expect(status.configured).toBe(true);
        expect(status.deviceId).not.toBe('');
    });
});

describe('cloud-sync-config.store 容错', () => {
    it('损坏的 forcePathStyle / lastSyncedRev 字符串回退安全值', async () => {
        const {runtime, kkv} = makeRuntime();
        kkv.inject(CLOUD_SYNC_KKV_MODULE, 'forcePathStyle', 'garbage');
        kkv.inject(CLOUD_SYNC_KKV_MODULE, 'lastSyncedRev', 'not-a-number');

        const config = await getConfigOrThrow(runtime);
        expect(config.forcePathStyle).toBe(false);
        const status = await getLocalStatusOrThrow(runtime);
        expect(status.lastSyncedRev).toBe(0);
    });

    it('forcePathStyle 接受 true/1；rev 解析取整数部分、负数归零', async () => {
        const {runtime, kkv} = makeRuntime();
        kkv.inject(CLOUD_SYNC_KKV_MODULE, 'forcePathStyle', '1');
        kkv.inject(CLOUD_SYNC_KKV_MODULE, 'lastSyncedRev', '42abc');

        expect((await getConfigOrThrow(runtime)).forcePathStyle).toBe(true);
        expect((await getLocalStatusOrThrow(runtime)).lastSyncedRev).toBe(42);

        kkv.inject(CLOUD_SYNC_KKV_MODULE, 'lastSyncedRev', '-5');
        expect((await getLocalStatusOrThrow(runtime)).lastSyncedRev).toBe(0);
    });

    it('字段部分缺失时逐字段回退，configured 仍为 false', async () => {
        const {runtime, kkv} = makeRuntime();
        // 只有 endpoint，缺 bucket / accessKeyId / SK / deviceId
        kkv.inject(CLOUD_SYNC_KKV_MODULE, 'endpoint', 'https://s3.example.com');

        const config = await getConfigOrThrow(runtime);
        expect(config.endpoint).toBe('https://s3.example.com');
        expect(config.bucket).toBe('');
        expect(config.pathPrefix).toBe(DEFAULT_CLOUD_SYNC_PATH_PREFIX);

        const status = await getLocalStatusOrThrow(runtime);
        expect(status.configured).toBe(false);
    });

    it('KKV 非 NOT_FOUND 错误原样抛出', async () => {
        const failing = {
            get: () => Promise.reject(new Error('disk on fire')),
        } as never;
        const broken = {
            kkv: failing,
            secretStore: new InMemorySecretStore(),
        } as unknown as CloudSyncConfigDeps;
        await expect(createCloudSyncConfigStore(broken).get()).rejects.toMatchObject({
            name: 'Error',
            message: 'disk on fire',
        });
    });

    it('校验失败时不落任何 KKV / SKSP 写入', async () => {
        const {runtime, kkv, secretStore} = makeRuntime();
        for (const patch of [
            {endpoint: ' '},
            {bucket: ' '},
            {accessKeyId: ' '},
            {secretAccessKey: ' '},
        ]) {
            // 九期把四处非空校验从 throw new Error 改成 Result.err（INFRA_VALIDATION_FAILED），
            // 断言随之从 rejects.toThrow 改为判 Result.err 的 detail。
            const r = await createCloudSyncConfigStore(runtime).set({...validInput(), ...patch});
            expect(r.ok).toBe(false);
            if (!r.ok) expect((r.error.details as {detail?: string}).detail).toMatch(/请填写/);
        }
        expect(await kkv.listKeys(CLOUD_SYNC_KKV_MODULE)).toEqual([]);
        expect(await secretStore.has(CLOUD_SYNC_SECRET_REF)).toBe(false);
    });

    it('deviceLabel 空白时不写 label key', async () => {
        const {runtime, kkv} = makeRuntime();
        await createCloudSyncConfigStore(runtime).set({...validInput(), deviceLabel: '   '});
        expect(kkv.raw(CLOUD_SYNC_KKV_MODULE, 'deviceLabel')).toBeUndefined();
    });
});

describe('cloud-sync-config.store buildS3StorageConfig / readCloudSyncSecretKey', () => {
    it('未配置完整时抛错', async () => {
        const {runtime} = makeRuntime();
        const denied = await createCloudSyncConfigStore(runtime).buildS3StorageConfig();
        expect(denied.ok).toBe(false);
        if (!denied.ok) {
            expect(denied.error.message).toBe('cloud sync not configured');
            expect(denied.error.messageKey).toBe('error.cloud_sync.not_configured');
        }
    });

    it('已存配置组装 S3StorageConfig，SK 从 SKSP 读取', async () => {
        const {runtime} = makeRuntime();
        await createCloudSyncConfigStore(runtime).set(validInput());
        const s3Result = await createCloudSyncConfigStore(runtime).buildS3StorageConfig();
        if (!s3Result.ok) throw s3Result.error;
        const s3 = s3Result.value;
        expect(s3).toEqual({
            endpoint: 'https://s3.example.com',
            bucket: 'my-bucket',
            region: 'us-east-1',
            accessKeyId: 'AKID',
            secretAccessKey: 'SK-plain',
            forcePathStyle: true,
        });
    });

    it('overrides 优先于已存配置（可临时换 SK 测试连接）', async () => {
        const {runtime} = makeRuntime();
        await createCloudSyncConfigStore(runtime).set(validInput());
        const s3Result = await createCloudSyncConfigStore(runtime).buildS3StorageConfig({
            endpoint: 'https://other.example.com',
            secretAccessKey: 'SK-tmp',
            forcePathStyle: false,
        });
        if (!s3Result.ok) throw s3Result.error;
        const s3 = s3Result.value;
        expect(s3.endpoint).toBe('https://other.example.com');
        expect(s3.secretAccessKey).toBe('SK-tmp');
        expect(s3.forcePathStyle).toBe(false);
        expect(s3.bucket).toBe('my-bucket');
    });

    it('readCloudSyncSecretKey 未设置时返回 null', async () => {
        const {runtime} = makeRuntime();
        expect(await createCloudSyncConfigStore(runtime).readSecretKey()).toBeNull();
    });

    it('首次保存配置时生成的 deviceId 是 UUID v4 形状', async () => {
        const {runtime, kkv} = makeRuntime();
        const saved = await createCloudSyncConfigStore(runtime).set(validInput());
        if (!saved.ok) throw saved.error;
        expect(kkv.raw(CLOUD_SYNC_KKV_MODULE, 'deviceId')).toMatch(
            /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
        );
    });
});
