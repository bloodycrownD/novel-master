import type {CoreRows} from '@novel-master/core/registry';
type PersistentPreferences = CoreRows['persistentPreferences'];
import type {KkvService} from '@novel-master/core/service/kkv';
import {PREF_KEY_VFS_VERSION_RETENTION_LIMIT, VFS_VERSION_RETENTION_DEFAULT} from '@novel-master/core/model/persistent-preferences';
import {CoreServices} from '@novel-master/core/registry';
import type {UiPrefStore} from '@/lib/repository/ui-pref/port/ui-pref.port';
import {APP_UI_KKV_MODULE} from '@/lib/repository/ui-pref/app-ui-keys';
import {Container} from '@/lib/container';
import {Result} from '@novel-master/core/common';
import {createMemoryKkv} from './helpers/memory-kkv';

/** createMemoryKkv 的 set 现返回裸 undefined；仓储读写契约已统一走 Result，这里把 set 补成 Result.ok。 */
function memoryKkv(): KkvService {
    const base = createMemoryKkv();
    return {
        ...base,
        set: async (module: string, key: string, value: string) => {
            const saved = await base.set(module, key, value);
            return saved ?? Result.ok(undefined);
        },
    };
}

/** 注入点在 KKV（ui-pref fold 后 readBoolPref / writeBoolPref 闭包捕获 kkv 读写，同 ui-pref.repository.test 口径）：get 脚本 raw 值，set 传 spy 供持久化断言。 */
function storeWith(raw: Record<string, string | undefined>, set = jest.fn(async () => ({ok: true as const, value: undefined}))): UiPrefStore {
    const kkv = {
        get: async (_module: string, key: string) => ({
            // 错误通道迁移四期：appUi.get 走 Result（未写值归一 undefined，读失败归 err）。
            ok: true as const,
            value: raw[key],
        }),
        set,
        listKeys: jest.fn(async () => []),
    } as unknown as KkvService;
    // 对象装配改道（原 UiPrefRepository.create(kkv) 工厂）：kkv 假件登记进核心登记表后取 uiPref 行。
    CoreServices.register('kkvService', kkv);
    return Container.get('uiPrefRepository');
}

/** core raw 偏好口的内存替身：versionRetentionLimit 的读写只经过 getPreference / setPreference。 */
function prefsWith(raw: Record<string, string | undefined>): PersistentPreferences {
    return {
        getPreference: jest.fn(async (key: string) => ({ok: true as const, value: raw[key]})),
        setPreference: jest.fn(async (key: string, value: string) => {
            raw[key] = value;
            return {ok: true as const, value: undefined};
        }),
    } as unknown as PersistentPreferences;
}

/** 只造聊天配置服务要的两个 core 服务口；本文件只测富文本 / 消息通知两组读写。对象装配改道（原 new ChatConfigService(deps)）：假件登记进登记表后取 chatConfig 行。 */
function serviceWith(store: UiPrefStore) {
    Container.register('preferences', {} as never);
    Container.register('compactionConditionsRepository', {} as never);
    Container.register('uiPrefRepository', store as never);
    return Container.get('chatConfig');
}

/** 版本保留上限用例专用：preferences 是真实数据源，store 恒空。 */
function serviceWithPrefs(preferences: PersistentPreferences) {
    Container.register('preferences', preferences as never);
    Container.register('compactionConditionsRepository', {} as never);
    Container.register('uiPrefRepository', storeWith({}) as never);
    return Container.get('chatConfig');
}

describe('chat-rich-text-pref', () => {
    it('defaults to false when key is missing', async () => {
        CoreServices.register('kkvService', memoryKkv());
        const store = Container.get('uiPrefRepository');
        await expect(serviceWith(store).richText.read()).resolves.toBe(false);
    });

    it('round-trips true after write', async () => {
        CoreServices.register('kkvService', memoryKkv());
        const store = Container.get('uiPrefRepository');
        const service = serviceWith(store);
        await service.richText.write(true);
        await expect(service.richText.read()).resolves.toBe(true);
        await expect(store.listKeys()).resolves.toContain('chatRichText');
    });
});

describe('message-notification-pref', () => {
    it('未配置时默认关闭', async () => {
        await expect(serviceWith(storeWith({})).notifications.read()).resolves.toBe(false);
    });

    it('读取已持久化的关闭状态', async () => {
        await expect(serviceWith(storeWith({messageNotification: 'false'})).notifications.read()).resolves.toBe(false);
    });

    it('读取已持久化的开启状态', async () => {
        await expect(serviceWith(storeWith({messageNotification: 'true'})).notifications.read()).resolves.toBe(true);
    });

    it('写入按 true/false 字符串持久化', async () => {
        const set = jest.fn(async () => ({ok: true as const, value: undefined}));
        const store = storeWith({}, set);
        await serviceWith(store).notifications.write(false);
        expect(set).toHaveBeenCalledWith(APP_UI_KKV_MODULE, 'messageNotification', 'false');
        await serviceWith(store).notifications.write(true);
        expect(set).toHaveBeenCalledWith(APP_UI_KKV_MODULE, 'messageNotification', 'true');
    });

    it('非法值回退默认（关）', async () => {
        await expect(serviceWith(storeWith({messageNotification: 'bogus'})).notifications.read()).resolves.toBe(false);
    });

    it('读失败（KKV 异常）回退默认（关）', async () => {
        CoreServices.register('kkvService', {
            get: jest.fn(async () => ({
                ok: false as const,
                error: new Error('kkv down'),
            })),
            set: jest.fn(async () => undefined),
            listKeys: jest.fn(async () => []),
        } as unknown as KkvService);
        const store = Container.get('uiPrefRepository');
        await expect(serviceWith(store).notifications.read()).resolves.toBe(false);
    });

    it('KKV 未写值：get 走 NOT_FOUND 回退 APP_UI_DEFAULTS，默认关', async () => {
        CoreServices.register('kkvService', memoryKkv());
        const store = Container.get('uiPrefRepository');
        // 锁 defaults 表翻转：若 APP_UI_DEFAULTS 仍为 'true'，get 回退命中
        // readBoolPref 的 raw === 'true' 分支直返 true，本断言即挂。
        await expect(serviceWith(store).notifications.read()).resolves.toBe(false);
    });

    it('写失败沿 Result.err 回传', async () => {
        jest.spyOn(console, 'warn').mockImplementation(() => {});
        const set = jest.fn(async () => ({ok: true as const, value: undefined}));
        const store = storeWith({}, set);
        (set as jest.Mock).mockResolvedValue({ok: false as const, error: new Error('disk full')});
        const saved = await serviceWith(store).notifications.write(true);
        expect(saved.ok).toBe(false);
        jest.restoreAllMocks();
    });
});

// vfs-unified-path-rework Step 17（变更点 41 / T-GC2 设置入口）：版本保留上限
// 经 core raw 偏好口读写，键常量与回落口径走 @novel-master/core/model/persistent-preferences。
describe('version-retention-limit-pref', () => {
    it('未配置时默认 20', async () => {
        await expect(serviceWithPrefs(prefsWith({})).versionRetentionLimit.read()).resolves.toBe(VFS_VERSION_RETENTION_DEFAULT);
    });

    it('写入 5 后读回 5（改设置生效）', async () => {
        const raw: Record<string, string | undefined> = {};
        const prefs = prefsWith(raw);
        const service = serviceWithPrefs(prefs);
        const saved = await service.versionRetentionLimit.write(5);
        expect(saved.ok).toBe(true);
        await expect(service.versionRetentionLimit.read()).resolves.toBe(5);
    });

    it('写入按字符串持久化，键为 core 常量', async () => {
        const prefs = prefsWith({});
        await serviceWithPrefs(prefs).versionRetentionLimit.write(7);
        expect(prefs.setPreference).toHaveBeenCalledWith(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, '7');
    });

    it('存储脏值（非整数 / 0 / 负数）读侧回落默认 20', async () => {
        for (const dirty of ['abc', '0', '-3']) {
            await expect(serviceWithPrefs(prefsWith({[PREF_KEY_VFS_VERSION_RETENTION_LIMIT]: dirty})).versionRetentionLimit.read()).resolves.toBe(VFS_VERSION_RETENTION_DEFAULT);
        }
    });

    it('读失败走回落默认 20', async () => {
        const prefs = {
            getPreference: jest.fn(async () => ({ok: false as const, error: new Error('kkv down')})),
            setPreference: jest.fn(async () => ({ok: true as const, value: undefined})),
        } as unknown as PersistentPreferences;
        await expect(serviceWithPrefs(prefs).versionRetentionLimit.read()).resolves.toBe(VFS_VERSION_RETENTION_DEFAULT);
    });

    it('写失败沿 Result.err 回传', async () => {
        const prefs = prefsWith({});
        (prefs.setPreference as jest.Mock).mockResolvedValue({ok: false as const, error: new Error('disk full')});
        const saved = await serviceWithPrefs(prefs).versionRetentionLimit.write(5);
        expect(saved.ok).toBe(false);
    });
});
