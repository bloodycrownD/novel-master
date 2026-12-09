import {AppErrorOps, AppError, Result} from '@novel-master/core/common';
import type {KkvService} from '@novel-master/core/service/kkv';
import {APP_UI_DEFAULTS, APP_UI_KKV_MODULE, APP_UI_KEY_LAST_RUN_VERSION, APP_UI_KEY_RICH_RENDER_EPOCH, APP_UI_KEY_THEME} from '../src/lib/repository/ui-pref/app-ui-keys';
import {UiPrefRepository} from '../src/lib/repository/ui-pref/impl/ui-pref.repository';
import {createMemoryKkv} from './helpers/memory-kkv';

type GetResult = {ok: true; value: string | undefined} | {ok: false; error: unknown};

/** 注入点在 KKV：create(kkv) 返回的 store 上挂 readEnumPref 等方法（fold 后无 store 形参），假 kkv 转发 get 给断言用 mock。 */
function kkvWithGet(get: jest.Mock<Promise<GetResult>, [string]>): KkvService {
    return {
        get: (_module: string, key: string) => get(key),
        set: jest.fn(async () => undefined),
        listKeys: jest.fn(async () => []),
    } as unknown as KkvService;
}

function failingKkv(): KkvService {
    return {get: jest.fn(async () => Result.err(new AppError('KKV_CONFLICT', {detail: 'io'})))} as unknown as KkvService;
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
        const prefs = UiPrefRepository.create(failingKkv());
        const read = await prefs.get(APP_UI_KEY_THEME);
        expect(read.ok).toBe(false);
    });
});

describe('UiPrefStore readEnumPref', () => {
    const ALLOWED = ['legacy-rn', 'webview'] as const;

    it('returns the stored value when it is in the allowed list', async () => {
        const get = jest.fn(async (_key: string): Promise<GetResult> => ({ok: true, value: 'legacy-rn'}));
        const prefs = UiPrefRepository.create(kkvWithGet(get));
        await expect(prefs.readEnumPref('chatTranscriptEngine', ALLOWED, 'webview')).resolves.toBe('legacy-rn');
        expect(get).toHaveBeenCalledWith('chatTranscriptEngine');
    });

    it('falls back to default on invalid stored value', async () => {
        const get = jest.fn(async (_key: string): Promise<GetResult> => ({ok: true, value: 'nope'}));
        const prefs = UiPrefRepository.create(kkvWithGet(get));
        await expect(prefs.readEnumPref('chatTranscriptEngine', ALLOWED, 'webview')).resolves.toBe('webview');
    });

    it('falls back to default when KKV get fails', async () => {
        const get = jest.fn(async (_key: string): Promise<GetResult> => ({
            ok: false,
            error: new Error('kkv boom'),
        }));
        const prefs = UiPrefRepository.create(kkvWithGet(get));
        await expect(prefs.readEnumPref('chatTranscriptEngine', ALLOWED, 'webview')).resolves.toBe('webview');
    });
});

describe('UiPrefStore readBoolPref', () => {
    it.each([
        ['true', true],
        ['false', false],
    ])('parses stored %s', async (raw, expected) => {
        const get = jest.fn(async (_key: string): Promise<GetResult> => ({ok: true, value: raw as string}));
        const prefs = UiPrefRepository.create(kkvWithGet(get));
        await expect(prefs.readBoolPref('chatRichText', false)).resolves.toBe(expected);
    });

    it('falls back to default on invalid stored value', async () => {
        const get = jest.fn(async (_key: string): Promise<GetResult> => ({ok: true, value: 'yes'}));
        const prefs = UiPrefRepository.create(kkvWithGet(get));
        await expect(prefs.readBoolPref('chatRichText', false)).resolves.toBe(false);
    });

    it('falls back to default when KKV get fails', async () => {
        const get = jest.fn(async (_key: string): Promise<GetResult> => ({
            ok: false,
            error: new Error('kkv boom'),
        }));
        const prefs = UiPrefRepository.create(kkvWithGet(get));
        await expect(prefs.readBoolPref('chatStreamBatchEnabled', true)).resolves.toBe(true);
    });
});

describe('UiPrefStore writeBoolPref', () => {
    it('persists true/false as strings', async () => {
        const kkvSet = jest.fn(async () => undefined);
        const prefs = UiPrefRepository.create({set: kkvSet} as unknown as KkvService);

        await prefs.writeBoolPref('chatRichText', true);
        await prefs.writeBoolPref('chatRichText', false);
        expect(kkvSet).toHaveBeenNthCalledWith(1, APP_UI_KKV_MODULE, 'chatRichText', 'true');
        expect(kkvSet).toHaveBeenNthCalledWith(2, APP_UI_KKV_MODULE, 'chatRichText', 'false');
    });

    it('returns Err (and warns) when KKV set fails', async () => {
        const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
        const kkvSet = jest.fn(async () => {
            throw new Error('disk full');
        });
        const prefs = UiPrefRepository.create({set: kkvSet} as unknown as KkvService);

        const saved = await prefs.writeBoolPref('chatRichText', true);
        if (saved.ok) throw new Error('expected writeBoolPref to fail');
        expect(String(saved.error.message)).toMatch(/disk full/);
        expect(warnSpy).toHaveBeenCalled();
        warnSpy.mockRestore();
    });
});

describe('UiPrefStore syncAppVersionForRichRender', () => {
    /** 永远 ok（未写值回 undefined）的内存 KKV：epoch 逻辑只关心键值，不触 NOT_FOUND 分支；data 由用例持有以便直接断言落盘值。 */
    function okKkv(data: Record<string, string>): KkvService {
        return {
            async get(_module: string, key: string) {
                return Result.ok(data[key]);
            },
            async set(_module: string, key: string, value: string) {
                data[key] = value;
            },
            async listKeys() {
                return Object.keys(data);
            },
        } as unknown as KkvService;
    }

    it('keeps epoch when version unchanged', async () => {
        const data: Record<string, string> = {[APP_UI_KEY_LAST_RUN_VERSION]: '1.0.0', [APP_UI_KEY_RICH_RENDER_EPOCH]: '3'};
        const prefs = UiPrefRepository.create(okKkv(data));
        const syncResult = await prefs.syncAppVersionForRichRender('1.0.0');
        if (!syncResult.ok) throw syncResult.error;
        expect(syncResult.value).toBe(3);
        expect(data[APP_UI_KEY_RICH_RENDER_EPOCH]).toBe('3');
    });

    it('increments epoch when version changes', async () => {
        const data: Record<string, string> = {[APP_UI_KEY_LAST_RUN_VERSION]: '1.0.0', [APP_UI_KEY_RICH_RENDER_EPOCH]: '2'};
        const prefs = UiPrefRepository.create(okKkv(data));
        const syncResult = await prefs.syncAppVersionForRichRender('1.0.1');
        if (!syncResult.ok) throw syncResult.error;
        expect(syncResult.value).toBe(3);
        expect(data[APP_UI_KEY_LAST_RUN_VERSION]).toBe('1.0.1');
        expect(data[APP_UI_KEY_RICH_RENDER_EPOCH]).toBe('3');
    });

    it('读失败沿 Result.err 接力，不在仓储层吞成 0', async () => {
        const prefs = UiPrefRepository.create(failingKkv());
        const syncResult = await prefs.syncAppVersionForRichRender('1.0.1');
        expect(syncResult.ok).toBe(false);
        expect(AppErrorOps.is((syncResult as {error: AppError}).error, 'KKV_CONFLICT')).toBe(true);
    });
});
