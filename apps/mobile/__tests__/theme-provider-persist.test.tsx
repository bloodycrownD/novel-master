/**
 * 主题地基 T-T5：明暗仲裁（开关关 → 手选值；开 → 跟随系统；全新安装 → 浅色；
 * 开关开时 setMode → 关闭跟随并写手选明暗）；持久化失败不冒泡；种子色读写与预览。
 */
import {beforeEach, describe, expect, it, jest} from '@jest/globals';
import React, {useReducer} from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {ThemeProvider} from '@/shell/providers/ThemeProvider';
import {APP_UI_KEY_THEME, APP_UI_KEY_THEME_FOLLOW_SYSTEM, APP_UI_KEY_THEME_SEED_COLOR} from '@/lib/repository/ui-pref/app-ui-keys';
import {Scheme} from '@/ui/theme/scheme';
import {useTheme, type ThemeContextValue} from '@/ui/theme/ThemeContext';

const store = new Map<string, string>();
const mockAppUi = {
    get: jest.fn(async (key: string) => ({ok: true, value: store.get(key)})),
    set: jest.fn(async (key: string, value: string): Promise<Result<void, Error>> => {
        store.set(key, value);
        return Result.ok(undefined);
    }),
    listKeys: jest.fn(async () => [] as string[]),
};
let ctx: ThemeContextValue | undefined;
let mockRuntimeStatus = 'ready';

jest.mock('@/components/app/novel-master-context', () => ({
    useNovelMaster: () => ({status: mockRuntimeStatus}),
}));

import {LogFactory, Result} from '@novel-master/core/common';
import {AppearanceService} from '@/lib/service/appearance/impl/appearance.service';
import {AppearancePrefRepository} from '@/lib/repository/appearance-pref/impl/appearance-pref.repository';
import type {UiPrefStore} from '@/lib/repository/ui-pref/port/ui-pref.port';
import {fakeServices, resetFakeServices} from '../test-utils/fake-services';

// ThemeProvider 已切 registry 取件（Container.get('appearance')）：测试按槽给替身
// （spec §10.1），读未填槽即抛，装配顺序错了当场红。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

type SystemScheme = 'light' | 'dark' | null;
// RN 的 Jest 预设把 useColorScheme 整个模块换成了恒返回 light 的 jest.fn；这里拿到那个 fn 改返回值，
// 再靠父组件重渲染 ThemeProvider 模拟系统明暗切换。
const mockUseColorScheme = (jest.requireMock('react-native/Libraries/Utilities/useColorScheme') as {default: jest.Mock<(next?: SystemScheme) => SystemScheme | undefined>}).default;
let bumpShell: (() => void) | undefined;

function Harness() {
    ctx = useTheme();
    return null;
}

function Shell() {
    const [, bump] = useReducer((n: number) => n + 1, 0);
    bumpShell = bump;
    return (
        <ThemeProvider>
            <Harness />
        </ThemeProvider>
    );
}

function setSystem(next: SystemScheme) {
    mockUseColorScheme.mockReturnValue(next);
    act(() => {
        bumpShell?.();
    });
}

async function settle() {
    await act(async () => {
        await new Promise(resolve => setImmediate(resolve));
    });
}

async function mountLoaded() {
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(<Shell />);
        await settle();
    });
    expect(ctx!.loaded).toBe(true);
    return {ctx: () => ctx!, unmount: () => act(() => renderer.unmount())};
}

beforeEach(() => {
    resetFakeServices();
    // 依赖登记槽（对象装配后服务/仓储无构造参数）：uiPref 给 mock 槽、appearancePref 给真仓储
    // （类内经 Container.get('uiPrefRepository') 读上面的 mock 槽）、appearance 给无参真服务——链路与生产一致。
    fakeServices('uiPrefRepository', mockAppUi as unknown as UiPrefStore);
    fakeServices('appearancePrefRepository', new AppearancePrefRepository());
    fakeServices('appearance', new AppearanceService());
    jest.clearAllMocks();
    store.clear();
    mockAppUi.set.mockImplementation(async (key: string, value: string) => {
        store.set(key, value);
        return Result.ok(undefined);
    });
    setSystem('light');
});

describe('ThemeProvider 装配前的渲染', () => {
    it('登记表尚未装配（加载 / 失败屏阶段）时渲染不抛错，明暗取手选值', async () => {
        resetFakeServices();
        mockRuntimeStatus = 'loading';
        let renderer!: TestRenderer.ReactTestRenderer;
        try {
            await act(async () => {
                renderer = TestRenderer.create(<Shell />);
            });
            expect(ctx!.mode).toBe('light');
            expect(ctx!.loaded).toBe(false);
        } finally {
            mockRuntimeStatus = 'ready';
        }
        await act(async () => renderer.unmount());
    });

    it('登记表未装配时持久化回调静默返回 ok、不写盘（界面状态照常乐观更新）', async () => {
        resetFakeServices();
        mockRuntimeStatus = 'loading';
        let renderer!: TestRenderer.ReactTestRenderer;
        try {
            await act(async () => {
                renderer = TestRenderer.create(<Shell />);
            });
            await act(async () => {
                expect((await ctx!.persistSeedColor('#FF0000')).ok).toBe(true);
            });
            expect(ctx!.seedColor).toBe('#FF0000');
            await act(async () => {
                expect((await ctx!.clearSeedColor()).ok).toBe(true);
                expect((await ctx!.setFollowSystem(true)).ok).toBe(true);
            });
            expect(mockAppUi.set).not.toHaveBeenCalled();
        } finally {
            mockRuntimeStatus = 'ready';
        }
        await act(async () => renderer.unmount());
    });
});

describe('ThemeProvider 明暗仲裁', () => {
    beforeEach(() => {
        setSystem('dark');
    });

    it('T-T5 全新安装：没有任何偏好时是浅色（即使系统是深色），种子色为默认绿', async () => {
        const mounted = await mountLoaded();
        expect(mounted.ctx().mode).toBe('light');
        expect(mounted.ctx().followSystem).toBe(false);
        expect(mounted.ctx().seedColor).toBe(Scheme.DEFAULT_SEED_COLOR);
        expect(mounted.ctx().tokens).toEqual(Scheme.tokensFor(Scheme.DEFAULT_SEED_COLOR, 'light'));
        mounted.unmount();
    });

    it('T-T5 开关关：系统深色也保持手选值；系统切换不跟随', async () => {
        store.set(APP_UI_KEY_THEME, 'light');
        store.set(APP_UI_KEY_THEME_FOLLOW_SYSTEM, 'false');
        const mounted = await mountLoaded();
        expect(mounted.ctx().mode).toBe('light');
        setSystem('light');
        setSystem('dark');
        expect(mounted.ctx().mode).toBe('light');
        mounted.unmount();
    });

    it('T-T5 开关开：跟随系统，系统切换时立即变化', async () => {
        store.set(APP_UI_KEY_THEME, 'light');
        store.set(APP_UI_KEY_THEME_FOLLOW_SYSTEM, 'true');
        const mounted = await mountLoaded();
        expect(mounted.ctx().mode).toBe('dark');
        setSystem('light');
        expect(mounted.ctx().mode).toBe('light');
        setSystem('dark');
        expect(mounted.ctx().mode).toBe('dark');
        mounted.unmount();
    });

    it('开关开且系统值未知：回落手选值', async () => {
        store.set(APP_UI_KEY_THEME, 'dark');
        store.set(APP_UI_KEY_THEME_FOLLOW_SYSTEM, 'true');
        const mounted = await mountLoaded();
        setSystem(null);
        expect(mounted.ctx().mode).toBe('dark');
        mounted.unmount();
    });

    it('T-T5 开关开时 setMode：关闭跟随系统，并把传入的手选值落盘', async () => {
        store.set(APP_UI_KEY_THEME, 'light');
        store.set(APP_UI_KEY_THEME_FOLLOW_SYSTEM, 'true');
        const mounted = await mountLoaded();
        expect(mounted.ctx().mode).toBe('dark');

        await act(async () => {
            expect((await mounted.ctx().setMode('light')).ok).toBe(true);
        });
        expect(mounted.ctx().followSystem).toBe(false);
        expect(mounted.ctx().mode).toBe('light');
        expect(mounted.ctx().manualMode).toBe('light');
        expect(store.get(APP_UI_KEY_THEME)).toBe('light');
        expect(store.get(APP_UI_KEY_THEME_FOLLOW_SYSTEM)).toBe('false');

        // 关闭后系统再变也不跟随
        setSystem('dark');
        expect(mounted.ctx().mode).toBe('light');
        mounted.unmount();
    });

    it('开关关时 setMode：只写手选值，不动跟随开关', async () => {
        store.set(APP_UI_KEY_THEME, 'light');
        const mounted = await mountLoaded();
        await act(async () => {
            await mounted.ctx().setMode('dark');
        });
        expect(mounted.ctx().mode).toBe('dark');
        expect(store.get(APP_UI_KEY_THEME)).toBe('dark');
        expect(store.get(APP_UI_KEY_THEME_FOLLOW_SYSTEM)).toBeUndefined();
        mounted.unmount();
    });

    it('manualMode 暴露手选值：跟随系统时与仲裁后的 mode 分离', async () => {
        store.set(APP_UI_KEY_THEME, 'light');
        store.set(APP_UI_KEY_THEME_FOLLOW_SYSTEM, 'true');
        const mounted = await mountLoaded();
        expect(mounted.ctx().manualMode).toBe('light');
        expect(mounted.ctx().mode).toBe('dark');
        mounted.unmount();
    });

    it('setFollowSystem 落盘并立即生效', async () => {
        const mounted = await mountLoaded();
        await act(async () => {
            expect((await mounted.ctx().setFollowSystem(true)).ok).toBe(true);
        });
        expect(mounted.ctx().followSystem).toBe(true);
        expect(mounted.ctx().mode).toBe('dark');
        expect(store.get(APP_UI_KEY_THEME_FOLLOW_SYSTEM)).toBe('true');
        mounted.unmount();
    });
});

describe('ThemeProvider 持久化失败不冒泡', () => {
    beforeEach(() => {
        mockAppUi.set.mockImplementation(async () => Result.err(new Error('kv busy')));
    });

    it('setMode：appUi.set reject 时 warn 有日志、无 unhandled rejection、乐观切换生效', async () => {
        // 持久化失败告警已迁到 AppLog（core LogFactory）通道，由 appearance 服务打出：
        // scope 即旧 console 前缀方括号里的标识，message 固定为 'persist theme pref failed'。
        const records: {level: string; scope: string; message: string; detail?: Record<string, unknown>}[] = [];
        const detach = LogFactory.addSink({write: record => records.push(record)});
        const unhandled: unknown[] = [];
        const onUnhandled = (reason: unknown) => {
            unhandled.push(reason);
        };
        process.on('unhandledRejection', onUnhandled);
        const mounted = await mountLoaded();
        try {
            await act(async () => {
                expect((await mounted.ctx().setMode('dark')).ok).toBe(false);
            });
            expect(mounted.ctx().mode).toBe('dark');

            await act(async () => {
                // void setMode 场景：不 await，也不应产生 unhandled rejection。
                void mounted.ctx().setMode('light');
                await settle();
            });

            const warns = records.filter(record => record.level === 'warn' && record.scope === 'appearance');
            expect(warns.length).toBeGreaterThanOrEqual(1);
            expect(warns[0]!.message).toBe('persist theme pref failed');
            expect(warns[0]!.detail).toEqual(
                expect.objectContaining({error: expect.objectContaining({name: 'Error', message: 'kv busy'})}),
            );
            expect(unhandled).toEqual([]);
        } finally {
            process.off('unhandledRejection', onUnhandled);
            detach();
            mounted.unmount();
        }
    });

    it('setFollowSystem / persistSeedColor：写失败返回 err 且界面保持乐观值', async () => {
        jest.spyOn(console, 'warn').mockImplementation(() => {});
        const mounted = await mountLoaded();
        await act(async () => {
            expect((await mounted.ctx().setFollowSystem(true)).ok).toBe(false);
            expect((await mounted.ctx().persistSeedColor('#FF0000')).ok).toBe(false);
        });
        expect(mounted.ctx().followSystem).toBe(true);
        expect(mounted.ctx().seedColor).toBe('#FF0000');
        mounted.unmount();
        jest.restoreAllMocks();
    });
});

describe('ThemeProvider 种子色', () => {
    it('已保存的种子色读回生效；非法值回退默认绿', async () => {
        store.set(APP_UI_KEY_THEME_SEED_COLOR, '#ff00aa');
        const mounted = await mountLoaded();
        expect(mounted.ctx().seedColor).toBe('#FF00AA');
        expect(mounted.ctx().tokens.primary).toBe(Scheme.tokensFor('#FF00AA', 'light').primary);
        mounted.unmount();

        store.set(APP_UI_KEY_THEME_SEED_COLOR, 'not-a-color');
        const fallback = await mountLoaded();
        expect(fallback.ctx().seedColor).toBe(Scheme.DEFAULT_SEED_COLOR);
        fallback.unmount();
    });

    it('context 里的 scheme 与 tokens 同源：tokens 就是 scheme 对应明暗的那套，种子色变了 scheme 才换', async () => {
        // 开跟随系统，系统明暗才会进到 mode。
        store.set(APP_UI_KEY_THEME_FOLLOW_SYSTEM, 'true');
        const mounted = await mountLoaded();
        const scheme = mounted.ctx().scheme;
        expect(scheme.seedColor).toBe(Scheme.DEFAULT_SEED_COLOR);
        expect(mounted.ctx().tokens).toEqual(Scheme.tokens(scheme.light));
        setSystem('dark');
        expect(mounted.ctx().scheme).toBe(scheme);
        expect(mounted.ctx().tokens).toEqual(Scheme.tokens(scheme.dark));
        act(() => {
            mounted.ctx().previewSeedColor('#FF0000');
        });
        expect(mounted.ctx().scheme).not.toBe(scheme);
        expect(mounted.ctx().scheme).toBe(Scheme.material('#FF0000'));
        expect(mounted.ctx().tokens).toEqual(Scheme.tokens(Scheme.material('#FF0000').dark));
        mounted.unmount();
    });

    it('previewSeedColor 只改内存不落盘；非法值忽略', async () => {
        const mounted = await mountLoaded();
        const before = mounted.ctx().tokens.primary;
        act(() => {
            mounted.ctx().previewSeedColor('#0000FF');
        });
        expect(mounted.ctx().seedColor).toBe('#0000FF');
        expect(mounted.ctx().tokens.primary).not.toBe(before);
        expect(mockAppUi.set).not.toHaveBeenCalled();

        act(() => {
            mounted.ctx().previewSeedColor('oops');
        });
        expect(mounted.ctx().seedColor).toBe('#0000FF');
        mounted.unmount();
    });

    it('clearSeedColor 清键并回到默认（空串即未设置）', async () => {
        store.set(APP_UI_KEY_THEME_SEED_COLOR, '#FF0000');
        const mounted = await mountLoaded();
        expect(mounted.ctx().seedColor).toBe('#FF0000');
        await act(async () => {
            expect((await mounted.ctx().clearSeedColor()).ok).toBe(true);
        });
        expect(mounted.ctx().seedColor).toBe(Scheme.DEFAULT_SEED_COLOR);
        expect(mounted.ctx().tokens).toEqual(Scheme.tokensFor(Scheme.DEFAULT_SEED_COLOR, 'light'));
        expect(store.get(APP_UI_KEY_THEME_SEED_COLOR)).toBe('');
        mounted.unmount();
        const remounted = await mountLoaded();
        expect(remounted.ctx().seedColor).toBe(Scheme.DEFAULT_SEED_COLOR);
        remounted.unmount();
    });
});
