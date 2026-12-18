/**
 * exp/unistyles 动态主题实验的接线守卫：ThemeProvider 在 mode / 种子色变化时，
 * 必须把新算出的整套 token 喂给 Unistyles（setTheme 切主题名 + updateTheme 原地更新
 * 明暗两套内容）。官方 jest mocks 的 setTheme/updateTheme 是 no-op——本文件只证
 * 「喂了什么、何时喂」；「喂完后样式表原生重算、组件不经 React 重渲染」是库的契约
 * （docs guides/theming：更新当前选中主题会自动应用并通知所有样式表），真机验证清单见交付报告。
 */
import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {UnistylesRuntime} from 'react-native-unistyles';
import {ThemeProvider} from '@/shell/providers/ThemeProvider';
import {Scheme} from '@/ui/theme/scheme';
import {useTheme, type ThemeContextValue} from '@/ui/theme/ThemeContext';

const store = new Map<string, string>();
const mockAppUi = {
    get: jest.fn(async (key: string) => ({ok: true, value: store.get(key)})),
    set: jest.fn(async (key: string, value: string) => {
        store.set(key, value);
        return {ok: true as const, value: undefined};
    }),
    listKeys: jest.fn(async () => [] as string[]),
};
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

function Harness() {
    ctx = useTheme();
    return null;
}

async function mountLoaded() {
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(<ThemeProvider><Harness /></ThemeProvider>);
        await new Promise(resolve => setImmediate(resolve));
    });
    expect(ctx!.loaded).toBe(true);
    return {ctx: () => ctx!, unmount: () => act(() => renderer.unmount())};
}

/** updateTheme 的 updater 收到任意「当前主题」都应吐出新种子色的整套 token（本实现不读当前值）。 */
function fedTokens(call: [string, (current: unknown) => unknown], mode: 'light' | 'dark', seed: string): boolean {
    return (call[1]({}) as Record<string, unknown>).primary === Scheme.tokensFor(seed, mode).primary;
}

beforeEach(() => {
    // 依赖登记槽（对象装配后服务/仓储无构造参数）：uiPref 给 mock 槽、appearancePref 给真仓储
    // （类内经 Container.get('uiPrefRepository') 读上面的 mock 槽）、appearance 给无参真服务——链路与生产一致。
    fakeServices('uiPrefRepository', mockAppUi as unknown as UiPrefStore);
    fakeServices('appearancePrefRepository', new AppearancePrefRepository());
    fakeServices('appearance', new AppearanceService());
    store.clear();
});

afterEach(() => {
    jest.restoreAllMocks();
});

describe('exp/unistyles 动态主题接线', () => {
    it('挂载即同步：setTheme 切到仲裁后的明暗，updateTheme 喂两套整套 token', async () => {
        const setTheme = jest.spyOn(UnistylesRuntime, 'setTheme');
        const updateTheme = jest.spyOn(UnistylesRuntime, 'updateTheme');
        const mounted = await mountLoaded();
        expect(setTheme).toHaveBeenCalledWith('light');
        expect(updateTheme.mock.calls.filter(([name]) => name === 'light')).toHaveLength(1);
        expect(updateTheme.mock.calls.filter(([name]) => name === 'dark')).toHaveLength(1);
        const light = updateTheme.mock.calls.find(([name]) => name === 'light')!;
        const dark = updateTheme.mock.calls.find(([name]) => name === 'dark')!;
        expect(light[1](Scheme.tokensFor(Scheme.DEFAULT_SEED_COLOR, 'light'))).toEqual(Scheme.tokensFor(Scheme.DEFAULT_SEED_COLOR, 'light'));
        expect(dark[1](Scheme.tokensFor(Scheme.DEFAULT_SEED_COLOR, 'dark'))).toEqual(Scheme.tokensFor(Scheme.DEFAULT_SEED_COLOR, 'dark'));
        mounted.unmount();
    });

    it('预览换种子色（不落盘）：updateTheme 收到新种子色算出的整套 token——这就是样式表自动重算的输入', async () => {
        const updateTheme = jest.spyOn(UnistylesRuntime, 'updateTheme');
        const mounted = await mountLoaded();
        updateTheme.mockClear();
        act(() => {
            mounted.ctx().previewSeedColor('#FF0000');
        });
        expect(mounted.ctx().seedColor).toBe('#FF0000');
        // 一次 effect = 一次同步 = 恰好明暗两套各喂一次。
        expect(updateTheme).toHaveBeenCalledTimes(2);
        expect(updateTheme.mock.calls.every(([name]) => name === 'light' || name === 'dark')).toBe(true);
        const [first, second] = updateTheme.mock.calls as [[string, (current: unknown) => unknown], [string, (current: unknown) => unknown]];
        expect(fedTokens(first, 'light', '#FF0000')).toBe(true);
        expect(fedTokens(second, 'dark', '#FF0000')).toBe(true);
        mounted.unmount();
    });

    it('切深浅模式：setTheme 切到目标主题名，两套主题内容同步重喂', async () => {
        const setTheme = jest.spyOn(UnistylesRuntime, 'setTheme');
        const updateTheme = jest.spyOn(UnistylesRuntime, 'updateTheme');
        const mounted = await mountLoaded();
        setTheme.mockClear();
        updateTheme.mockClear();
        await act(async () => {
            await mounted.ctx().setMode('dark');
        });
        expect(mounted.ctx().mode).toBe('dark');
        expect(setTheme).toHaveBeenCalledWith('dark');
        expect(updateTheme).toHaveBeenCalledTimes(2);
        expect(updateTheme.mock.calls[0]![0]).toBe('light');
        expect(updateTheme.mock.calls[1]![0]).toBe('dark');
        expect(updateTheme.mock.calls[0]![1](Scheme.tokensFor(Scheme.DEFAULT_SEED_COLOR, 'light'))).toEqual(Scheme.tokensFor(Scheme.DEFAULT_SEED_COLOR, 'light'));
        expect(updateTheme.mock.calls[1]![1](Scheme.tokensFor(Scheme.DEFAULT_SEED_COLOR, 'dark'))).toEqual(Scheme.tokensFor(Scheme.DEFAULT_SEED_COLOR, 'dark'));
        mounted.unmount();
    });
});
