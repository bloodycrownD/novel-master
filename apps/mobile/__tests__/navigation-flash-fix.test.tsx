/**
 * 导航转场白闪 fix-E 防线回归（flash/G-1，cr-fix-spec round2）。
 *
 * 背景：fix-E（spec 补篇 3 / 变更点 #22-#24）三点防线全为纯 JS，全仓此前无
 * RootNavigator / StackScreenLayout 测试面（白闪族已四轮返工），删了不会红。
 * 本套件只锁防线形态、零实现改动：
 * - 渲染面：StackScreenLayout 屏根 View 实际带主题 background 底色（#24）；
 * - 源码契约面：RootNavigator 的 navHost 外衬（#22）与 navigationTheme 对齐
 *   （#23）——readFileSync 源码断言惯例先例见
 *   rich-document-webview-annotate-menu.test.tsx:97-105。
 * 样式迁移 B（2026-12-07）：屏根/外衬底色改走 unistyles 主题样式表
 * （styles/shell/navigation/*.styles），渲染断言取注册的浅色主题值，
 * 源码断言同步指向样式文件。
 */
import React from 'react';
import {StyleSheet, View} from 'react-native';
import {describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {UI_TOKENS} from './helpers/ui-test-utils';

jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({goBack: jest.fn()}),
    useRoute: () => ({key: 'test-route-key'}),
}));

// 真实 AppHeader 调 useHeaderContext，无 Provider 即 throw（先例：
// composer-fullscreen.test.tsx:254）。
jest.mock('@/components/chrome/AppHeader', () => ({AppHeader: () => null}));

import {StackScreenLayout} from '@/shell/navigation/StackScreenLayout';

describe('导航转场白闪 fix-E 防线（flash/G-1）', () => {
    // T-PF9：屏根底色（#24）——转场 alpha 混合若剥到屏根，露的是主题色而非窗口浅色。
    it('T-PF9：StackScreenLayout 屏根 View 渲染主题 background 底色', () => {
        let tree: TestRenderer.ReactTestRenderer;
        act(() => {
            tree = TestRenderer.create(
                <StackScreenLayout pageKey="About">
                    <View />
                </StackScreenLayout>,
            );
        });
        // 取屏根（树序第一个 View；子项是测试自挂的空 View）。
        const root = tree!.root.findAllByType(View)[0];
        const flat = StyleSheet.flatten(root?.props?.style as never) as Record<
            string,
            unknown
        >;
        expect(flat).toEqual(expect.objectContaining({backgroundColor: UI_TOKENS.background}));
    });

    // T-PF10：RootNavigator 源码契约（#22 navHost 外衬 + #23 nav 主题对齐）——
    // 两处均为 JS-only 改动，渲染面需要整棵导航树（本测试不搭），源码断言锁形态。
    it('T-PF10：RootNavigator 源码含 navHost 外衬与 navigationTheme 对齐', () => {
        const src = readFileSync(
            join(__dirname, '../src/shell/navigation/RootNavigator.tsx'),
            'utf8',
        );
        // #22：NavigationContainer 外包 navHost View（底色在样式表的 navHost 键）。
        expect(src).toMatch(/<View style=\{styles\.navHost\}>/);
        const stylesSrc = readFileSync(
            join(__dirname, '../src/styles/shell/navigation/RootNavigator.styles.ts'),
            'utf8',
        );
        // navHost 的「占满 + 主题底」组合收进共享布局预设 screenFill
        // （styles/shared/layout.styles，2026-12 档位收口；原 S8 片内同名函数已并入）：
        // 消费点锁展开引用，值源锁预设函数体，两段合起来与原
        // 「navHost: {flex: 1, backgroundColor: theme.background}」断言等值。
        expect(stylesSrc).toMatch(/navHost:\s*\{\s*\.\.\.screenFill\(theme\)\s*\}/);
        const presetSrc = readFileSync(
            join(__dirname, '../src/styles/shared/layout.styles.ts'),
            'utf8',
        );
        expect(presetSrc).toMatch(/screenFill\s*=\s*\(theme:\s*ThemeTokens\)\s*=>\s*\(\{\s*flex:\s*1,\s*backgroundColor:\s*theme\.background\s*\}\)/);
        // #23：NavigationContainer 挂 theme={navigationTheme}；导航主题由种子色经
        // PaperTheme.buildNavigation 生成（与 paper 主题同源），深色必须取深色那一套——
        // 缺省的 react-navigation DefaultTheme 是浅色，转场剥开的底不得是浅色。
        // 颜色一致性由 __tests__/ui-theme-scheme.test.ts 对纯函数断言。
        expect(src).toContain('theme={navigationTheme}');
        expect(src).toMatch(/PaperTheme\.buildNavigation\(scheme\)/);
        expect(src).toMatch(/mode\s*===\s*'dark'\s*\?\s*navigationThemes\.DarkTheme\s*:\s*navigationThemes\.LightTheme/);
    });
});
