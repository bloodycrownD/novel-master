/**
 * tests/G-2 集成用例：手机端 CloudSyncService × 核心 CloudSyncServiceFactory
 * （真 config / flow manager）× 真平台 IO（createCloudSyncStorageIo 的 SK 闭包）
 * 均不 mock。
 *
 * 选取不触网的 service 路径（未配置 / 配置不完整的短路分支、远端 rev 拒网兜底），
 * 验证手机端服务真实消费核心服务从 KKV + SKSP 装载的状态。
 */
import {AppError, Result} from '@novel-master/core/common';
import {ObjectStorageRegistry} from '@novel-master/core/driver/cloud-sync';
import type {CloudSyncService as CloudSyncCoreService} from '@novel-master/core/service/cloud-sync';
import type {CloudSyncService} from '@/lib/service/cloud-sync/port/cloud-sync.port';
import {CloudSyncPlatformIo} from '@/lib/service/cloud-sync/impl/cloud-sync-platform-io';
import {CoreServices} from '@novel-master/core/registry';
import {Container} from '@/lib/container';

// SKSP ref 键面锚定（红线 R1）：与核心 config manager / 平台 IO 闭包逐字同值。
const SECRET_REF = 'cloud-sync/s3-secret-key';

class InMemoryKkv {
    private map = new Map<string, string>();
    async get(module: string, key: string) {
        const value = this.map.get(`${module}/${key}`);
        if (value === undefined) {
            return Result.err(new AppError('KKV_NOT_FOUND', {module, key}));
        }
        return Result.ok(value);
    }
    async set(module: string, key: string, value: string): Promise<Result<void, AppError>> {
        this.map.set(`${module}/${key}`, value);
        return Result.ok(undefined);
    }
    async delete(module: string, key: string) {
        this.map.delete(`${module}/${key}`);
        return Result.ok(undefined);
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

function makeDeps() {
    const kkv = new InMemoryKkv();
    const secretStore = new InMemorySecretStore();
    // 外部 IO 边界：核心侧存储客户端的 head/get 立即拒绝（readRemoteRev 的 throw
    // 由手机端 getStatusView 的 catch 兜成 remoteRev 0），保证「不触网」且不遗留挂起句柄。
    const rejectingStorage = {
        head: () => Promise.reject(new Error('no network in tests')),
        get: () => Promise.reject(new Error('no network in tests')),
        put: () => Promise.reject(new Error('no network in tests')),
    };
    // 对象装配改道（原 CloudSyncServiceFactory.create + 字面量 deps 直构）：核心侧经
    // kkvManager（存储守卫清偿后的内部行；kkvService 外部行不再被本链路消费）/ secretManager
    // 两行 + ObjectStorageRegistry 驱动登记后取核心 cloudSync 行；手机端壳经
    // cloudSyncRepository 行 + cloudSyncSeams 条目登记后取 cloudSync 行。rejectingStorage
    // 留作核心条目里的拒网存储（「不触网」口径不变）。
    (CoreServices as unknown as {register(name: string, value: unknown): void}).register('kkvManager', kkv);
    (CoreServices as unknown as {register(name: string, value: unknown): void}).register('secretManager', {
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
    });
    ObjectStorageRegistry.register({name: 's3', createStorage: () => rejectingStorage as never, probeStorage: async () => Result.err(new AppError('CLOUD_SYNC_NOT_CONFIGURED'))});
    const coreService = CoreServices.get('cloudSyncService') as CloudSyncCoreService;
    // 平台 IO 走真实现（SK 经 secretStore 闭包解析）：pull 入口在触网前就被
    // 「SK 缺失 → CLOUD_SYNC_NOT_CONFIGURED」拦下。
    Container.register('cloudSyncRepository', coreService as never);
    Container.register('cloudSyncSeams', {createStorage: CloudSyncPlatformIo.createCloudSyncStorageIo().createStorage} as never);
    Container.register('dbBackupManager', {exportToPath: jest.fn(), importFromBytes: jest.fn(), importFromPath: jest.fn()} as never);
    Container.register('agentActivityRepository' as never, {isActive: () => false} as never);
    const service = Container.get('cloudSync');
    return {service, secretStore};
}

/** 错误通道迁移四期：status view 已知失败沿 Result 上行；测试只走成功路径。 */
async function getStatusViewOrThrow(service: CloudSyncService) {
    const r = await service.getStatusView();
    if (!r.ok) throw r.error;
    return r.value;
}

describe('cloud-sync.service × 核心云同步服务 集成', () => {
    it('未配置时 getStatusView 短路返回且不触网', async () => {
        const {service} = makeDeps();
        const view = await getStatusViewOrThrow(service);
        expect(view.configured).toBe(false);
        expect(view.remoteRev).toBe(0);
        expect(view.suggestPull).toBe(false);
        expect(view.lastSyncedRev).toBe(0);
    });

    it('未配置时 pull / push 沿 Result.err 收 NOT_CONFIGURED', async () => {
        const {service} = makeDeps();
        const pullDenied = await service.pull(jest.fn());
        expect(pullDenied.ok).toBe(false);
        if (!pullDenied.ok) {
            expect(pullDenied.error).toMatchObject({key: 'CLOUD_SYNC_NOT_CONFIGURED'});
        }
        const pushDenied = await service.push();
        expect(pushDenied.ok).toBe(false);
        if (!pushDenied.ok) {
            expect(pushDenied.error).toMatchObject({key: 'CLOUD_SYNC_NOT_CONFIGURED'});
        }
    });

    it('service 真实消费核心配置面写入的配置：SK 缺失即视为未配置', async () => {
        const {service, secretStore} = makeDeps();
        const saved = await service.saveConfig({
            endpoint: 'https://s3.example.com',
            bucket: 'my-bucket',
            region: '',
            pathPrefix: '',
            accessKeyId: 'AKID',
            secretAccessKey: 'SK-plain',
            forcePathStyle: false,
        });
        expect(saved.ok).toBe(true);
        // 配置完整 → configured；远端 rev 读取因存储拒绝而回退 0（service 的 catch 兜底）
        const configuredView = await getStatusViewOrThrow(service);
        expect(configuredView.configured).toBe(true);
        expect(configuredView.remoteRev).toBe(0);

        // SK 被清除后（如用户手动清库），核心装载的 hasSecretKey 回落 false，
        // service 走未配置短路而不触网
        await secretStore.delete(SECRET_REF);
        const view = await getStatusViewOrThrow(service);
        expect(view.configured).toBe(false);
        expect(view.remoteRev).toBe(0);
    });
});
