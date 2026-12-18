/**
 * 主题地基 T-T6：取色即时生效（节流预览）、手势结束即持久化、重新挂载后读回保持、恢复默认清键。
 * reanimated-color-picker 是原生手势组件，Jest 下用局部 mock 代替；ThemeProvider 走真实实现。
 */
import {beforeEach, describe, expect, it, jest} from '@jest/globals';
import React from 'react';
import {Result} from '@novel-master/core/common';
import TestRenderer, {act} from 'react-test-renderer';
import {APP_UI_KEY_THEME_SEED_COLOR} from '@/lib/repository/ui-pref/app-ui-keys';
import {Scheme} from '@/ui/theme/scheme';
import {useTheme, type ThemeContextValue} from '@/ui/theme/ThemeContext';
import {ThemeProvider} from '@/shell/providers/ThemeProvider';
import {ThemePickerScreen} from '@/screens/appearance/ThemePickerScreen';

const store = new Map<string, string>();
const mockAppUi = {
    get: jest.fn(async (key: string) => ({ok: true, value: store.get(key)})),
    set: jest.fn(async (key: string, value: string): Promise<Result<void, Error>> => {
        store.set(key, value);
        return Result.ok(undefined);
    }),
    listKeys: jest.fn(async () => [] as string[]),
};
const mockShowToast = jest.fn();
let ctx: ThemeContextValue | undefined;

jest.mock('@/components/app/novel-master-context', () => ({
    useNovelMaster: () => ({status: 'ready'}),
}));

import {AppearanceService} from '@/lib/service/appearance/impl/appearance.service';
import {AppearancePrefRepository} from '@/lib/repository/appearance-pref/impl/appearance-pref.repository';
import type {UiPrefStore} from '@/lib/repository/ui-pref/port/ui-pref.port';
import {fakeServices} from '../test-utils/fake-services';

// ThemeProvider 已切 registry 取件（Container.get('appearance')）：测试按槽给替身
// （spec §10.1），读未填槽即抛，装配顺序错了当场红。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

jest.mock('@/ui/toast/toast-context', () => ({
    useToast: () => ({showToast: mockShowToast}),
}));

// SettingsPage 读底部安全区给滚动留白；测试里没有 SafeAreaProvider，给固定 insets。
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual<Record<string, unknown>>('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

jest.mock('reanimated-color-picker', () => {
    const mockReact = require('react');
    const {View} = require('react-native');
    return {
        __esModule: true,
        // 只保留两条 JS 回调：这是取色器对外暴露的全部契约。
        default: (props: {onChangeJS?: (c: {hex: string}) => void; onCompleteJS?: (c: {hex: string}) => void; children?: React.ReactNode}) =>
            mockReact.createElement(View, {testID: 'color-picker', onChangeJS: props.onChangeJS, onCompleteJS: props.onCompleteJS}, props.children),
        Panel5: () => null,
        HueSlider: () => null,
    };
});

function Probe() {
    ctx = useTheme();
    return null;
}

async function mount() {
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(
            <ThemeProvider>
                <ThemePickerScreen />
                <Probe />
            </ThemeProvider>,
        );
        await new Promise(resolve => setImmediate(resolve));
    });
    expect(ctx!.loaded).toBe(true);
    return {
        ctx: () => ctx!,
        root: renderer.root,
        picker: () => renderer.root.findByProps({testID: 'color-picker'}),
        unmount: () => act(() => renderer.unmount()),
    };
}

beforeEach(() => {
    // 依赖登记槽（对象装配后服务/仓储无构造参数）：uiPref 给 mock 槽、appearancePref 给真仓储
    // （类内经 Container.get('uiPrefRepository') 读上面的 mock 槽）、appearance 给无参真服务——链路与生产一致。
    fakeServices('uiPrefRepository', mockAppUi as unknown as UiPrefStore);
    fakeServices('appearancePrefRepository', new AppearancePrefRepository());
    fakeServices('appearance', new AppearanceService());
    jest.clearAllMocks();
    store.clear();
});

describe('ThemePickerScreen T-T6', () => {
    it('拖动只预览不落盘：onChangeJS 节流（80 ms 内合并），token 立即变', async () => {
        // 先用真实计时器挂载；假计时器只覆盖拖动那段，卸载后再切回（挂着假计时器卸载会卡住后续 act）。
        const mounted = await mount();
        const defaultPrimary = mounted.ctx().tokens.primary;
        expect(defaultPrimary).toBe(Scheme.tokensFor(Scheme.DEFAULT_SEED_COLOR, 'light').primary);
        jest.useFakeTimers();
        try {
            act(() => {
                mounted.picker().props.onChangeJS({hex: '#ff0000'});
            });
            expect(mounted.ctx().seedColor).toBe('#FF0000');
            expect(mounted.ctx().tokens.primary).not.toBe(defaultPrimary);
            expect(mounted.ctx().tokens.primary).toBe(Scheme.tokensFor('#FF0000', 'light').primary);
            expect(mockAppUi.set).not.toHaveBeenCalled();

            // 80 ms 内的第二次拖动：延迟到节流窗口结束才生效。
            act(() => {
                mounted.picker().props.onChangeJS({hex: '#0000ff'});
            });
            expect(mounted.ctx().seedColor).toBe('#FF0000');
            act(() => {
                jest.advanceTimersByTime(79);
            });
            expect(mounted.ctx().seedColor).toBe('#FF0000');
            act(() => {
                jest.advanceTimersByTime(1);
            });
            expect(mounted.ctx().seedColor).toBe('#0000FF');
            expect(mockAppUi.set).not.toHaveBeenCalled();
            mounted.unmount();
        } finally {
            jest.useRealTimers();
        }
    });

    it('手势结束（onCompleteJS）立即持久化；重新挂载后读回保持', async () => {
        const mounted = await mount();
        await act(async () => {
            mounted.picker().props.onCompleteJS({hex: '#ff0000'});
        });
        expect(mockAppUi.set).toHaveBeenCalledWith(APP_UI_KEY_THEME_SEED_COLOR, '#FF0000');
        expect(mounted.ctx().seedColor).toBe('#FF0000');
        expect(mockShowToast).not.toHaveBeenCalled();
        mounted.unmount();

        const remounted = await mount();
        expect(remounted.ctx().seedColor).toBe('#FF0000');
        expect(remounted.ctx().tokens).toEqual(Scheme.tokensFor('#FF0000', 'light'));
        remounted.unmount();
    });

    it('恢复默认：清键、token 回到默认值', async () => {
        store.set(APP_UI_KEY_THEME_SEED_COLOR, '#FF0000');
        const mounted = await mount();
        expect(mounted.ctx().seedColor).toBe('#FF0000');
        mockAppUi.set.mockClear();

        // 「恢复默认」是 SettingsPage 里唯一的可点行；按 testID 取，别再靠「恰好只有一个按钮」。
        const reset = mounted.root.findAll(node => node.props.testID === 'theme-picker-reset' && typeof node.props.onPress === 'function');
        expect(reset.length).toBeGreaterThanOrEqual(1);
        // 「恢复默认」仍是 SettingsPage 里唯一的可点元素。
        expect(mounted.root.findAll(node => node.props.role === 'button' && typeof node.props.onPress === 'function')).toHaveLength(1);
        // 第一个是行组件实例（props 里有 title / icon），其后是宿主节点。
        expect(reset[0].props.title).toBe('恢复默认');
        expect(reset[0].props.icon).toBe('restore');
        await act(async () => {
            await reset[0].props.onPress();
        });
        expect(mockAppUi.set).toHaveBeenCalledWith(APP_UI_KEY_THEME_SEED_COLOR, '');
        expect(mounted.ctx().seedColor).toBe(Scheme.DEFAULT_SEED_COLOR);
        expect(mounted.ctx().tokens).toEqual(Scheme.tokensFor(Scheme.DEFAULT_SEED_COLOR, 'light'));
        mounted.unmount();

        const remounted = await mount();
        expect(remounted.ctx().seedColor).toBe(Scheme.DEFAULT_SEED_COLOR);
        remounted.unmount();
    });

    it('节流窗口内 onChangeJS(A) 后立刻 onCompleteJS(B)：落盘的是 B，尾随预览不再把 A 写回', async () => {
        const mounted = await mount();
        jest.useFakeTimers();
        try {
            act(() => {
                mounted.picker().props.onChangeJS({hex: '#ff0000'});
                mounted.picker().props.onChangeJS({hex: '#00ff00'});
                mounted.picker().props.onCompleteJS({hex: '#0000ff'});
            });
            expect(mounted.ctx().seedColor).toBe('#0000FF');
            act(() => {
                jest.advanceTimersByTime(500);
            });
            expect(mounted.ctx().seedColor).toBe('#0000FF');
            mounted.unmount();
        } finally {
            jest.useRealTimers();
        }
        await act(async () => {
            await Promise.resolve();
        });
        expect(mockAppUi.set.mock.calls.filter(call => call[0] === APP_UI_KEY_THEME_SEED_COLOR)).toEqual([[APP_UI_KEY_THEME_SEED_COLOR, '#0000FF']]);
    });

    it('手势未落定就离开页面：最后一次预览值在卸载时落盘', async () => {
        const mounted = await mount();
        act(() => {
            mounted.picker().props.onChangeJS({hex: '#00ff00'});
            mounted.unmount();
        });
        await act(async () => {
            await Promise.resolve();
        });
        expect(mockAppUi.set).toHaveBeenCalledWith(APP_UI_KEY_THEME_SEED_COLOR, '#00FF00');
    });

    it('持久化失败：toast 保存失败，不抛出', async () => {
        mockAppUi.set.mockImplementation(async () => Result.err(new Error('kv busy')));
        jest.spyOn(console, 'warn').mockImplementation(() => {});
        const mounted = await mount();
        await act(async () => {
            mounted.picker().props.onCompleteJS({hex: '#ff0000'});
        });
        expect(mockShowToast).toHaveBeenCalledWith('保存失败：kv busy', {kind: 'error'});
        expect(mounted.ctx().seedColor).toBe('#FF0000');
        mounted.unmount();
        jest.restoreAllMocks();
    });
});
