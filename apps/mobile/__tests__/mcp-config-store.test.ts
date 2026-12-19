/**
 * MCP 薄壳重组单测（spec mcp-support Step 13/14 / MCP 连接模型第四阶段，service-rules §二 R13）：
 *
 * - 写路径全部委托 core（core mcp 行装配的 McpConfigService + renameServer
 *   回滚链），连接管理器为真实例、其 invalidate / connect / connectUnconnected 上
 *   spy 以便观测调用；请求经 fakeRequestFn 拦网（不 发真网络）；KKV / SKSP 用内存
 *   实现跑真链路，装配路径与生产同款（core mcp 行 + prime 首读）
 * - rename 成功（密钥迁移 + afterRename 落点）与失败回滚（不留半截状态）
 * - create 撞名被拒转 throw 且不写任何密钥（CR-02 的 store 级断言）
 * - connect 直连 connectionManager.connect（作废由 core 负责）；停用与删除只
 *   invalidate 不连接（T-MO2）
 * - setToolDisabled 落库并刷新镜像；remove 连带清镜像、禁用表与 SKSP refs
 */
import {AppError, Result} from '@novel-master/core/common';
import type {KkvService} from '@novel-master/core/service/kkv';
import {CoreServices, type CoreRows} from '@novel-master/core/registry';
import {type McpConfigService, type McpRequestFn} from '@novel-master/core/service/mcp';
import {type McpServerConfig, type McpServerStatus} from '@novel-master/core/model/mcp';
import {Container} from '@/lib/container';
import type {McpRuntimeHandle} from '@/lib/service/mcp/port/mcp.port';

/** core McpConfigStoreFactory 的 KKV 键（internal 常量公开面无出口；值锚定 mcp-config-store.repository.ts:52-56，变了这里必须红）。 */
const KKV_MODULE = 'nm-mcp';
const KEY_SERVERS = 'servers';
const KEY_DISABLED_TOOLS = 'disabledTools';

/** 内存版 KKV（KkvService 全实现 + 测试注入 / 原读）。 */
class InMemoryKkv implements KkvService {
    private map = new Map<string, string>();

    private slot(module: string, key: string): string {
        return `${module}\u0000${key}`;
    }

    async listKeys(module: string) {
        return Result.ok([...this.map.keys()].filter(slot => slot.startsWith(`${module}\u0000`)).map(slot => slot.slice(module.length + 1)));
    }

    async get(module: string, key: string) {
        const value = this.map.get(this.slot(module, key));
        return value === undefined ? Result.err(new AppError('KKV_NOT_FOUND', {detail: `KKV key not found: ${module}/${key}`, module, key})) : Result.ok(value);
    }

    async set(module: string, key: string, value: string) {
        this.map.set(this.slot(module, key), value);
        return Result.ok(undefined);
    }

    async delete(module: string, key: string) {
        return this.map.delete(this.slot(module, key)) ? Result.ok(undefined) : Result.err(new AppError('KKV_NOT_FOUND', {detail: `KKV key not found: ${module}/${key}`, module, key}));
    }

    inject(module: string, key: string, value: string): void {
        this.map.set(this.slot(module, key), value);
    }

    raw(module: string, key: string): string | undefined {
        return this.map.get(this.slot(module, key));
    }
}

/** 内存版密钥管理器（secretManager 行）：四个行方法与核心 SecretManager 同形；读写经 set / delete 等 jest.fn 落同一张表，以便断言「未写密钥 / 清了哪些 ref」。 */
function createSecretStore(initial: Record<string, string> = {}) {
    const map = new Map<string, string>(Object.entries(initial));
    const store = {
        has: jest.fn(async (ref: string) => map.has(ref)),
        get: jest.fn(async (ref: string) => map.get(ref) ?? null),
        set: jest.fn(async (ref: string, value: string) => {
            map.set(ref, value);
        }),
        delete: jest.fn(async (ref: string) => map.delete(ref)),
    };
    return {
        ...store,
        queryByRefs: jest.fn(async (refs: readonly string[]): Promise<Result<Record<string, string>, AppError>> => {
            const found: Record<string, string> = {};
            for (const ref of refs) {
                const value = map.get(ref);
                if (value !== undefined) {
                    found[ref] = value;
                }
            }
            return Result.ok(found);
        }),
        queryByRef: jest.fn(async (ref: string): Promise<Result<string | null, AppError>> => Result.ok(map.get(ref) ?? null)),
        insertByRef: jest.fn(async (ref: string, plain: string): Promise<Result<void, AppError>> => {
            await store.set(ref, plain);
            return Result.ok(undefined);
        }),
        deleteByRefs: jest.fn(async (refs: readonly string[]): Promise<Result<number, AppError>> => {
            let deleted = 0;
            for (const ref of refs) {
                if (await store.delete(ref)) {
                    deleted += 1;
                }
            }
            return Result.ok(deleted);
        }),
    };
}

/** 请求经 fakeRequestFn 拦网（永不 发真网络）；组合工厂按各 server 的 timeoutMs 选建时拿到它。 */
const fakeRequestFn: McpRequestFn = async () => ({status: 500, headers: {}, bodyText: ''});

/** ref 构造的模块级真服务（buildSecretRef 是不碰存储的纯函数成员；值断言与生产同源）。di 改道（原 createMcpRuntime({kkv, secretStore, requestFnFor})）：三个依赖装成一代条目后取 mcp 行。 */
CoreServices.install({requestFnFor: () => fakeRequestFn});
CoreServices.register('kkvService', new InMemoryKkv());
CoreServices.register('secretManager', createSecretStore() as unknown as CoreRows['secretManager']);
const refConfigService: McpConfigService = CoreServices.get('mcpRuntime').configService;

function serverConfig(id: string): McpServerConfig {
    return {id, description: '', enabled: true, transport: {type: 'http', url: `https://${id}.example.com/mcp`}, timeoutMs: 120000, auth: {type: 'bearer', secretRef: refConfigService.buildSecretRef('bearer', id)}};
}

function serversJson(kkv: InMemoryKkv): unknown {
    const raw = kkv.raw(KKV_MODULE, KEY_SERVERS);
    return raw == null ? null : JSON.parse(raw);
}

function disabledJson(kkv: InMemoryKkv): unknown {
    const raw = kkv.raw(KKV_MODULE, KEY_DISABLED_TOOLS);
    return raw == null ? null : JSON.parse(raw);
}

interface SliceHarness {
    mcp: McpRuntimeHandle;
    configService: McpConfigService;
    kkv: InMemoryKkv;
    secretStore: ReturnType<typeof createSecretStore>;
    invalidate: jest.SpiedFunction<(serverId: string) => void>;
    connect: jest.SpiedFunction<(serverId: string) => Promise<McpServerStatus>>;
    connectUnconnected: jest.SpiedFunction<() => Promise<void>>;
}

async function makeHarness(seed: {servers?: McpServerConfig[]; disabledTools?: Record<string, readonly string[]>; secrets?: Record<string, string>} = {}): Promise<SliceHarness> {
    const kkv = new InMemoryKkv();
    if (seed.servers != null) kkv.inject(KKV_MODULE, KEY_SERVERS, JSON.stringify(seed.servers));
    if (seed.disabledTools != null) kkv.inject(KKV_MODULE, KEY_DISABLED_TOOLS, JSON.stringify(seed.disabledTools));
    const secretStore = createSecretStore(seed.secrets ?? {});
    // di 改道（原 createMcpRuntime）：install 清行缓存即一代新实例，装配路径与生产同款。
    CoreServices.install({requestFnFor: () => fakeRequestFn});
    CoreServices.register('kkvService', kkv);
    CoreServices.register('secretManager', secretStore as unknown as CoreRows['secretManager']);
    const seams = CoreServices.get('mcpRuntime');
    // 装配与运行同读一份（红线 R2③）：镜像首读走 prime，与生产装配路径同款。
    await seams.configService.prime();
    // 连接管理器为真实例（请求被 fakeRequestFn 拦网），观测面在三个连接入口方法上 spy。
    const invalidate = jest.spyOn(seams.connectionManager, 'invalidate');
    const connect = jest.spyOn(seams.connectionManager, 'connect');
    const connectUnconnected = jest.spyOn(seams.connectionManager, 'connectUnconnected');
    // 对象装配改道（原 new McpServiceImpl({mcpConfigRepository, mcpConfig})）：两个依赖登记进手机端登记表后取 mcp 行。
    Container.register('mcpConfigRepository', seams.configService as never);
    Container.register('mcpConfig', seams as never);
    const mcp = Container.get('mcp').mcp;
    return {mcp, configService: seams.configService, kkv, secretStore, invalidate, connect, connectUnconnected};
}

describe('mcp 薄壳重组（CR-09 / CR-02 / 连接模型第四阶段）', () => {
    it('rename 成功：KKV 原位替换、SKSP 密钥迁新 ref 清旧 ref、afterRename 落在新 ref、镜像刷新并 invalidate 新旧 ID', async () => {
        const oldConfig = serverConfig('a');
        const h = await makeHarness({servers: [oldConfig], secrets: {[refConfigService.buildSecretRef('bearer', 'a')]: 'key-a'}});
        const newConfig = {...oldConfig, id: 'b'};

        let afterRenameTarget = '';
        await h.mcp.rename('a', newConfig, async () => {
            afterRenameTarget = refConfigService.buildSecretRef('bearer', newConfig.id);
            await h.secretStore.insertByRef(afterRenameTarget, 'key-new');
        });

        expect(h.mcp.servers().map(config => config.id)).toEqual(['b']);
        expect(serversJson(h.kkv)).toEqual([JSON.parse(JSON.stringify(newConfig))]);
        expect(afterRenameTarget).toBe(refConfigService.buildSecretRef('bearer', 'b'));
        expect(await h.secretStore.get(refConfigService.buildSecretRef('bearer', 'b'))).toBe('key-new');
        expect(await h.secretStore.get(refConfigService.buildSecretRef('bearer', 'a'))).toBeNull();
        expect(h.invalidate).toHaveBeenCalledWith('a');
        expect(h.invalidate).toHaveBeenCalledWith('b');
    });

    it('rename 失败（afterRename 抛错）：转 throw 且回滚不留半截状态——配置回旧 ID、旧密钥仍在旧 ref', async () => {
        const oldConfig = serverConfig('a');
        const h = await makeHarness({servers: [oldConfig], secrets: {[refConfigService.buildSecretRef('bearer', 'a')]: 'key-a'}});

        await expect(
            h.mcp.rename('a', {...oldConfig, id: 'b'}, async () => {
                throw new Error('写 bearer 失败');
            }),
        ).rejects.toThrow('写 bearer 失败');

        expect(h.mcp.servers().map(config => config.id)).toEqual(['a']);
        expect(await h.secretStore.get(refConfigService.buildSecretRef('bearer', 'a'))).toBe('key-a');
        expect(await h.secretStore.get(refConfigService.buildSecretRef('bearer', 'b'))).toBeNull();
    });

    it('create 撞名被拒：转 throw、不写任何密钥、KKV 不变（CR-02 的 store 级断言）', async () => {
        const existing = serverConfig('a');
        const h = await makeHarness({servers: [existing], secrets: {[refConfigService.buildSecretRef('bearer', 'a')]: 'existing-key'}});

        await expect(h.mcp.create({...existing, auth: {type: 'bearer', secretRef: refConfigService.buildSecretRef('bearer', 'a')}})).rejects.toThrow('MCP ID 已存在: a');

        expect(h.secretStore.set).not.toHaveBeenCalled();
        expect(serversJson(h.kkv)).toEqual([JSON.parse(JSON.stringify(existing))]);
        expect(await h.secretStore.get(refConfigService.buildSecretRef('bearer', 'a'))).toBe('existing-key');
    });

    it('connect 直连 connectionManager.connect（作废由 core 负责，本层不再 invalidate）', async () => {
        const h = await makeHarness({servers: [serverConfig('a')]});

        await h.mcp.connect('a');

        expect(h.connect).toHaveBeenCalledWith('a');
        expect(h.invalidate).not.toHaveBeenCalled();
    });

    it('setToolDisabled 落库并刷新镜像，连接管理器注入的 disabledTools 闭包即时反映', async () => {
        const h = await makeHarness({servers: [serverConfig('a')]});

        await h.mcp.setToolDisabled('a', 'x', true);
        expect(h.mcp.disabledTools('a')).toEqual(['x']);
        expect(disabledJson(h.kkv)).toEqual({a: ['x']});
        expect(h.configService.disabledToolsSync('a')).toEqual(['x']);

        await h.mcp.setToolDisabled('a', 'x', false);
        expect(h.mcp.disabledTools('a')).toEqual([]);
        expect(disabledJson(h.kkv)).toEqual({});
    });

    it('停用与删除只 invalidate 不连接（T-MO2）', async () => {
        const kept = serverConfig('b');
        const h = await makeHarness({servers: [serverConfig('a'), kept]});

        await h.mcp.setEnabled('a', false);
        expect(h.invalidate).toHaveBeenCalledWith('a');
        expect(h.connect).not.toHaveBeenCalled();
        expect(h.connectUnconnected).not.toHaveBeenCalled();

        await h.mcp.remove('a');
        expect(h.invalidate).toHaveBeenCalledWith('a');
        expect(h.connect).not.toHaveBeenCalled();
        expect(h.connectUnconnected).not.toHaveBeenCalled();
    });

    it('remove 后镜像与禁用表都清掉，SKSP 三 ref 一并清除', async () => {
        const kept = serverConfig('b');
        const h = await makeHarness({
            servers: [serverConfig('a'), kept],
            disabledTools: {a: ['x']},
            secrets: {[refConfigService.buildSecretRef('bearer', 'a')]: 'key-a', [refConfigService.buildSecretRef('oauth', 'a')]: '{"tokens":{}}'},
        });

        await h.mcp.remove('a');

        expect(h.mcp.servers().map(config => config.id)).toEqual(['b']);
        expect(h.mcp.disabledTools('a')).toEqual([]);
        expect(disabledJson(h.kkv)).toEqual({});
        expect(serversJson(h.kkv)).toEqual([JSON.parse(JSON.stringify(kept))]);
        expect(h.secretStore.delete).toHaveBeenCalledWith(refConfigService.buildSecretRef('bearer', 'a'));
        expect(h.secretStore.delete).toHaveBeenCalledWith(refConfigService.buildSecretRef('headers', 'a'));
        expect(h.secretStore.delete).toHaveBeenCalledWith(refConfigService.buildSecretRef('oauth', 'a'));
        expect(h.invalidate).toHaveBeenCalledWith('a');
    });
});
