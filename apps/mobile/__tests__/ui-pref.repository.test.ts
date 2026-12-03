import {AppErrorOps, AppError, Result} from '@novel-master/core/errors';
import type {KkvService} from '@novel-master/core/kkv';
import {APP_UI_DEFAULTS, APP_UI_KKV_MODULE, APP_UI_KEY_LAST_RUN_VERSION, APP_UI_KEY_RICH_RENDER_EPOCH, APP_UI_KEY_THEME} from '../src/lib/repository/app-ui-keys';
import type {UiPrefStore} from '../src/lib/repository/port/ui-pref.port';
import {UiPrefRepository} from '../src/lib/repository/impl/ui-pref.repository';

type GetResult = {ok: true; value: string | undefined} | {ok: false; error: unknown};

function storeWithGet(get: jest.Mock<Promise<GetResult>, [string]>): UiPrefStore {
    return {
        get,
        set: jest.fn(async () => undefined),
        listKeys: jest.fn(async () => []),
    } as unknown as UiPrefStore;
}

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

function failingStore(): UiPrefStore {
    return {get: jest.fn(async () => Result.err(new AppError('KKV_CONFLICT', {detail: 'io'})))} as unknown as UiPrefStore;
}

describe('UiPrefRepository.create', () => {
    it('returns default theme when key is missing', async () => {
        const prefs = UiPrefRepository.create(createMemoryKkv());
        await expect(prefs.get(APP_UI_KEY_THEME)).resolves.toEqual({
            ok: true,
            value: APP_UI_DEFAULTS[APP_UI_KEY_THEME],
        });
    });

    it('round-trips set and get', async () => {
        const kkv = createMemoryKkv();
        const prefs = UiPrefRepository.create(kkv);
        await prefs.set(APP_UI_KEY_THEME, 'dark');
        await expect(prefs.get(APP_UI_KEY_THEME)).resolves.toEqual({
            ok: true,
            value: 'dark',
        });
        const raw = await kkv.get(APP_UI_KKV_MODULE, APP_UI_KEY_THEME);
        expect(raw).toEqual({ok: true, value: 'dark'});
    });

    it('returns undefined for unknown keys', async () => {
        const prefs = UiPrefRepository.create(createMemoryKkv());
        await expect(prefs.get('unknown-key')).resolves.toEqual({
            ok: true,
            value: undefined,
        });
    });

    it('KKV 读失败（非 NOT_FOUND）沿 Result.err 接力，不回退默认值', async () => {
        const prefs = UiPrefRepository.create(failingStore() as unknown as KkvService);
        const read = await prefs.get(APP_UI_KEY_THEME);
        expect(read.ok).toBe(false);
    });
});

describe('UiPrefRepository readEnumPref', () => {
    const ALLOWED = ['legacy-rn', 'webview'] as const;

    it('returns the stored value when it is in the allowed list', async () => {
        const get = jest.fn(async () => ({ok: true, value: 'legacy-rn'}));
        await expect(
            UiPrefRepository.readEnumPref(
                storeWithGet(get),
                'chatTranscriptEngine',
                ALLOWED,
                'webview',
            ),
        ).resolves.toBe('legacy-rn');
        expect(get).toHaveBeenCalledWith('chatTranscriptEngine');
    });

    it('falls back to default on invalid stored value', async () => {
        const get = jest.fn(async () => ({ok: true, value: 'nope'}));
        await expect(
            UiPrefRepository.readEnumPref(
                storeWithGet(get),
                'chatTranscriptEngine',
                ALLOWED,
                'webview',
            ),
        ).resolves.toBe('webview');
    });

    it('falls back to default when store.get fails', async () => {
        const get = jest.fn(async () => ({
            ok: false,
            error: new Error('kkv boom'),
        }));
        await expect(
            UiPrefRepository.readEnumPref(
                storeWithGet(get),
                'chatTranscriptEngine',
                ALLOWED,
                'webview',
            ),
        ).resolves.toBe('webview');
    });

    it('falls back to default without touching KKV when store is null', async () => {
        const get = jest.fn(async () => ({ok: true, value: 'legacy-rn'}));
        await expect(
            UiPrefRepository.readEnumPref(null, 'chatTranscriptEngine', ALLOWED, 'webview'),
        ).resolves.toBe('webview');
        expect(get).not.toHaveBeenCalled();
    });
});

describe('UiPrefRepository readBoolPref', () => {
    it.each([
        ['true', true],
        ['false', false],
    ])('parses stored %s', async (raw, expected) => {
        const get = jest.fn(async () => ({ok: true, value: raw as string}));
        await expect(
            UiPrefRepository.readBoolPref(storeWithGet(get), 'chatRichText', false),
        ).resolves.toBe(expected);
    });

    it('falls back to default on invalid stored value', async () => {
        const get = jest.fn(async () => ({ok: true, value: 'yes'}));
        await expect(
            UiPrefRepository.readBoolPref(storeWithGet(get), 'chatRichText', false),
        ).resolves.toBe(false);
    });

    it('falls back to default when store.get fails', async () => {
        const get = jest.fn(async () => ({
            ok: false,
            error: new Error('kkv boom'),
        }));
        await expect(
            UiPrefRepository.readBoolPref(storeWithGet(get), 'chatStreamBatchEnabled', true),
        ).resolves.toBe(true);
    });

    it('falls back to default without touching KKV when store is undefined', async () => {
        await expect(
            UiPrefRepository.readBoolPref(undefined, 'chatStreamBatchEnabled', true),
        ).resolves.toBe(true);
    });
});

describe('UiPrefRepository writeBoolPref', () => {
    it('persists true/false as strings', async () => {
        const set = jest.fn(async () => undefined);
        const store = {
            get: jest.fn(async () => undefined),
            set,
            listKeys: jest.fn(async () => []),
        } as unknown as UiPrefStore;

        await UiPrefRepository.writeBoolPref(store, 'chatRichText', true);
        await UiPrefRepository.writeBoolPref(store, 'chatRichText', false);
        expect(set).toHaveBeenNthCalledWith(1, 'chatRichText', 'true');
        expect(set).toHaveBeenNthCalledWith(2, 'chatRichText', 'false');
    });

    it('returns Err (and warns) when store.set fails', async () => {
        const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
        const set = jest.fn(async () => {
            throw new Error('disk full');
        });
        const store = {
            get: jest.fn(async () => undefined),
            set,
            listKeys: jest.fn(async () => []),
        } as unknown as UiPrefStore;

        const saved = await UiPrefRepository.writeBoolPref(store, 'chatRichText', true);
        expect(saved.ok).toBe(false);
        expect(String(saved.error.message)).toMatch(/disk full/);
        expect(warnSpy).toHaveBeenCalled();
        warnSpy.mockRestore();
    });
});

describe('UiPrefRepository syncAppVersionForRichRender', () => {
    function mockStore(initial: Record<string, string> = {}): UiPrefStore {
        const store = {...initial};
        return {
            // 错误通道迁移四期：get 走 Result（未写值归一 undefined）。
            async get(key: string) {
                return {ok: true as const, value: store[key]};
            },
            async set(key: string, value: string) {
                store[key] = value;
            },
            async listKeys() {
                return Object.keys(store);
            },
        };
    }

    it('keeps epoch when version unchanged', async () => {
        const store = mockStore({
            [APP_UI_KEY_LAST_RUN_VERSION]: '1.0.0',
            [APP_UI_KEY_RICH_RENDER_EPOCH]: '3',
        });
        const syncResult = await UiPrefRepository.syncAppVersionForRichRender(store, '1.0.0');
        if (!syncResult.ok) throw syncResult.error;
        expect(syncResult.value).toBe(3);
        expect((await store.get(APP_UI_KEY_RICH_RENDER_EPOCH)).value).toBe('3');
    });

    it('increments epoch when version changes', async () => {
        const store = mockStore({
            [APP_UI_KEY_LAST_RUN_VERSION]: '1.0.0',
            [APP_UI_KEY_RICH_RENDER_EPOCH]: '2',
        });
        const syncResult = await UiPrefRepository.syncAppVersionForRichRender(store, '1.0.1');
        if (!syncResult.ok) throw syncResult.error;
        expect(syncResult.value).toBe(3);
        expect((await store.get(APP_UI_KEY_LAST_RUN_VERSION)).value).toBe('1.0.1');
        expect((await store.get(APP_UI_KEY_RICH_RENDER_EPOCH)).value).toBe('3');
    });

    it('读失败沿 Result.err 接力，不在仓储层吞成 0', async () => {
        const syncResult = await UiPrefRepository.syncAppVersionForRichRender(failingStore(), '1.0.1');
        expect(syncResult.ok).toBe(false);
        expect(AppErrorOps.is((syncResult as {error: AppError}).error, 'KKV_CONFLICT')).toBe(true);
    });
});
