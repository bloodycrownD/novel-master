import {AppError, Result} from '@novel-master/core/errors';
import type {KkvService} from '@novel-master/core/kkv';
import type {CompactionConditionsStore} from '@novel-master/core/compaction';
import type {PersistentPreferences} from '@novel-master/core';
import {UiPrefRepository} from '@/lib/repository/impl/ui-pref.repository';
import type {UiPrefStore} from '@/lib/repository/port/ui-pref.port';
import {createChatConfigService} from '@/lib/service/chat-config/chat-config.service';

function createMemoryKkv(): KkvService {
    const data = new Map<string, string>();
    const compound = (module: string, key: string) => `${module}\0${key}`;

    return {
        async listKeys(module: string) {
            const prefix = `${module}\0`;
            return [...data.keys()]
                .filter(k => k.startsWith(prefix))
                .map(k => k.slice(prefix.length));
        },
        async get(module: string, key: string) {
            const v = data.get(compound(module, key));
            if (v === undefined) {
                return Result.err(
                    new AppError('KKV_NOT_FOUND', {
                        detail: `KKV key not found: ${module}/${key}`,
                    }),
                );
            }
            return Result.ok(v);
        },
        async set(module: string, key: string, value: string) {
            data.set(compound(module, key), value);
        },
        async delete(module: string, key: string) {
            const k = compound(module, key);
            if (!data.has(k)) {
                return Result.err(
                    new AppError('KKV_NOT_FOUND', {
                        detail: `KKV key not found: ${module}/${key}`,
                    }),
                );
            }
            data.delete(k);
            return Result.ok(undefined);
        },
    };
}

function storeWith(raw: Record<string, string | undefined>): UiPrefStore {
    return {
        // 错误通道迁移四期：appUi.get 走 Result（未写值归一 undefined，读失败归 err）。
        get: jest.fn(async (key: string) => ({
            ok: true as const,
            value: raw[key],
        })),
        set: jest.fn(async () => undefined),
        listKeys: jest.fn(async () => []),
    };
}

/** 只造聊天配置服务要的两个 core 服务口；本文件只测富文本 / 消息通知两组读写。 */
function serviceWith(store: UiPrefStore) {
    return createChatConfigService({preferences: {} as PersistentPreferences, compaction: {} as CompactionConditionsStore, store});
}

describe('chat-rich-text-pref', () => {
    it('defaults to false when key is missing', async () => {
        const store = UiPrefRepository.create(createMemoryKkv());
        await expect(serviceWith(store).richText.read()).resolves.toBe(false);
    });

    it('round-trips true after write', async () => {
        const store = UiPrefRepository.create(createMemoryKkv());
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
        const store = storeWith({});
        await serviceWith(store).notifications.write(false);
        expect(store.set).toHaveBeenCalledWith('messageNotification', 'false');
        await serviceWith(store).notifications.write(true);
        expect(store.set).toHaveBeenCalledWith('messageNotification', 'true');
    });

    it('非法值回退默认（关）', async () => {
        await expect(serviceWith(storeWith({messageNotification: 'bogus'})).notifications.read()).resolves.toBe(false);
    });

    it('读失败（KKV 异常）回退默认（关）', async () => {
        const store = {
            get: jest.fn(async () => ({
                ok: false as const,
                error: new Error('kkv down'),
            })),
            set: jest.fn(async () => undefined),
            listKeys: jest.fn(async () => []),
        } as unknown as UiPrefStore;
        await expect(serviceWith(store).notifications.read()).resolves.toBe(false);
    });

    it('KKV 未写值：get 走 NOT_FOUND 回退 APP_UI_DEFAULTS，默认关', async () => {
        const store = UiPrefRepository.create(createMemoryKkv());
        // 锁 defaults 表翻转：若 APP_UI_DEFAULTS 仍为 'true'，get 回退命中
        // readBoolPref 的 raw === 'true' 分支直返 true，本断言即挂。
        await expect(serviceWith(store).notifications.read()).resolves.toBe(false);
    });

    it('写失败沿 Result.err 回传', async () => {
        jest.spyOn(console, 'warn').mockImplementation(() => {});
        const store = storeWith({});
        (store.set as jest.Mock).mockRejectedValue(new Error('disk full'));
        const saved = await serviceWith(store).notifications.write(true);
        expect(saved.ok).toBe(false);
        jest.restoreAllMocks();
    });
});
