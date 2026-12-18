/**
 * T-U1：Tabs / Badge 的色面全部来自主题 token。
 *
 * Badge 行为断言用 sentinel token（注册表覆盖成 sentinel 主题）：Badge 经 useVariants
 * 在渲染期解析（替身懒解析取当前注册表），组件内写死颜色字面量或接错 token 都会变红；
 * 静态断言再兜一层源码无颜色字面量。
 * exp/unistyles（样式迁移 B）：Tabs 的样式表改为模块顶层解析（动态函数与普通键都在
 * StyleSheet.create 里求值一次，不订阅后续注册表覆盖），所以 Tabs 的断言用真实浅色
 * token 值（与解析时注册的 light 同源）；「源码无颜色字面量」仍兜住字面量写死。
 * 本文件把 react-native-unistyles 换成会解析 variants 的替身（test-utils/unistyles-jest-mock）。
 */
import React from 'react';
import {StyleSheet, Text} from 'react-native';
import {readFileSync} from 'fs';
import {join} from 'path';
import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {StyleSheet as VariantStyleSheet} from 'react-native-unistyles';
import {Badge} from '@/ui/badge/Badge';
import {Tabs} from '@/ui/tabs/Tabs';
import {Scheme} from '@/ui/theme/scheme';
import type {ThemeTokens} from '@/ui/theme/tokens';
import {UI_TOKENS} from './helpers/ui-test-utils';

/** 各 token 一个独立 sentinel 值：断言「来自哪个 token」而不是「来自某个 token」。 */
const SENTINEL = {
    surface: 'sentinel/surface',
    text: 'sentinel/text',
    textSecondary: 'sentinel/textSecondary',
    border: 'sentinel/border',
    radiusFull: 999001,
    primary: 'sentinel/primary',
    onPrimary: 'sentinel/onPrimary',
    alwaysWhite: 'sentinel/alwaysWhite',
    primaryContainer: 'sentinel/primaryContainer',
    onPrimaryContainer: 'sentinel/onPrimaryContainer',
    surfaceVariant: 'sentinel/surfaceVariant',
    onSurfaceVariant: 'sentinel/onSurfaceVariant',
    warning: 'sentinel/warning',
    warningContainer: 'sentinel/warningContainer',
    onWarningContainer: 'sentinel/onWarningContainer',
    danger: 'sentinel/danger',
    successContainer: 'sentinel/successContainer',
    onSuccessContainer: 'sentinel/onSuccessContainer',
    errorContainer: 'sentinel/errorContainer',
    onErrorContainer: 'sentinel/onErrorContainer',
};

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({tokens: SENTINEL}),
}));

jest.mock('react-native-paper', () => {
    const mockReact = require('react');
    return {
        // paper Badge 是 Animated.Text；mock 掉动画层，只保留 style/children/testID 的透传面。
        Badge: (props: Record<string, unknown>) => mockReact.createElement('Text', props),
    };
});

const TABS_PATH = join(__dirname, '../src/ui/tabs/Tabs.tsx');
const BADGE_PATH = join(__dirname, '../src/ui/badge/Badge.tsx');

// exp/unistyles：Badge 的色面走 unistyles variants（jest 全局替身 test-utils/unistyles-jest-mock
// 会就地解析）。这里把注册表覆盖成 sentinel 主题（解析取首个注册主题），tone×variant → token
// 的映射表断言「来自哪个 token」而不是「来自某个 token」；下一测试文件的 setupFiles 会刷新注册表。
VariantStyleSheet.configure({themes: {light: SENTINEL as unknown as ThemeTokens, dark: SENTINEL as unknown as ThemeTokens}});

const HEX_LITERAL = /#[0-9a-fA-F]{3,8}\b/;
const FUNC_LITERAL = /\brgba?\s*\(/;

type Tone = 'primary' | 'neutral' | 'warning' | 'error';
type Variant = 'soft' | 'solid';

/** 四 tone × 两 variant → 底色与文字色的 token 键（spec Step 8 的映射）。 */
const BADGE_CASES: ReadonlyArray<{tone: Tone; variant: Variant; background: keyof typeof SENTINEL; color: keyof typeof SENTINEL}> = [
    {tone: 'primary', variant: 'soft', background: 'primaryContainer', color: 'onPrimaryContainer'},
    {tone: 'neutral', variant: 'soft', background: 'surfaceVariant', color: 'onSurfaceVariant'},
    {tone: 'warning', variant: 'soft', background: 'warningContainer', color: 'onWarningContainer'},
    {tone: 'error', variant: 'soft', background: 'errorContainer', color: 'onErrorContainer'},
    {tone: 'primary', variant: 'solid', background: 'primary', color: 'onPrimary'},
    {tone: 'neutral', variant: 'solid', background: 'text', color: 'surface'},
    {tone: 'warning', variant: 'solid', background: 'warning', color: 'text'},
    {tone: 'error', variant: 'solid', background: 'danger', color: 'surface'},
];

function flattenStyle(node: TestRenderer.ReactTestInstance): Record<string, unknown> {
    return (StyleSheet.flatten(node.props.style as never) ?? {}) as unknown as Record<string, unknown>;
}

describe('T-U1 Badge 色面来自 token', () => {
    it.each(BADGE_CASES)('$tone/$variant 的底色与文字色取自对应 token', ({tone, variant, background, color}) => {
        let tree!: TestRenderer.ReactTestRenderer;
        act(() => {
            tree = TestRenderer.create(<Badge tone={tone} variant={variant} testID={`badge-${tone}-${variant}`}>标签</Badge>);
        });
        // testID 同时挂在 Badge 函数节点与 mock 的 host Text 上，取承载 style 的 host 节点。
        const node = tree.root.findAllByProps({testID: `badge-${tone}-${variant}`}).find(instance => (instance.type as string) === 'Text');
        expect(node).toBeDefined();
        const style = flattenStyle(node!);
        expect(style.backgroundColor).toBe(SENTINEL[background]);
        expect(style.color).toBe(SENTINEL[color]);
    });

    it('Badge.tsx 源码不含颜色字面量', () => {
        const source = readFileSync(BADGE_PATH, 'utf8');
        expect(source).not.toMatch(HEX_LITERAL);
        expect(source).not.toMatch(FUNC_LITERAL);
    });
});

describe('T-U1 Tabs 选中/未选中样式来自 token', () => {
    function renderTabs(value: string): TestRenderer.ReactTestRenderer {
        let tree!: TestRenderer.ReactTestRenderer;
        act(() => {
            tree = TestRenderer.create(
                <Tabs
                    options={[
                        {value: 'sessions', label: '会话'},
                        {value: 'workspace', label: '项目工作区'},
                    ]}
                    value={value}
                    onChange={() => undefined}
                    testIDPrefix="chat-tabs"
                />,
            );
        });
        return tree;
    }

    // accessibilityState 是对象引用，findByProps 的严格相等匹配不了；Pressable 复合节点与其 host 节点都带同一份 props，取最外层。
    function findTab(tree: TestRenderer.ReactTestRenderer, selected: boolean): TestRenderer.ReactTestInstance {
        const hits = tree.root.findAll(node => node.props.accessibilityRole === 'tab' && node.props.accessibilityState?.selected === selected);
        expect(hits.length).toBeGreaterThan(0);
        return hits[0];
    }

    it('选中项：文字 alwaysWhite（主题色实底滑块上恒为白字，不跟 onPrimary 的深字回退）；自身不画底', () => {
        const tree = renderTabs('sessions');
        const tab = findTab(tree, true);
        expect(flattenStyle(tab).backgroundColor).toBeFalsy();
        expect(flattenStyle(tab.findByType(Text)).color).toBe(UI_TOKENS.alwaysWhite);
    });

    it('未选中项：文字 textSecondary（淡灰）且不加重', () => {
        const tree = renderTabs('sessions');
        const tab = findTab(tree, false);
        const label = tab.findByType(Text);
        const style = flattenStyle(label);
        expect(style.color).toBe(UI_TOKENS.textSecondary);
        expect(style.fontWeight).toBeUndefined();
    });

    it('胶囊槽：底色 surfaceVariant、圆角 radiusFull、不画底边；testID 按 prefix-value 生成', () => {
        const tree = renderTabs('workspace');
        expect(findTab(tree, true).props.testID).toBe('chat-tabs-workspace');
        // 胶囊槽是 tab 的父级：host 层（type 'View'）恰有一条 backgroundColor 来自 surfaceVariant 的容器。
        const rowViews = tree.root.findAll(node => flattenStyle(node).backgroundColor === UI_TOKENS.surfaceVariant && (node.type as string) === 'View');
        expect(rowViews).toHaveLength(1);
        expect(flattenStyle(rowViews[0]).borderRadius).toBe(UI_TOKENS.radiusFull);
        expect(flattenStyle(rowViews[0]).borderBottomWidth).toBeUndefined();
    });

    it('Tabs.tsx 源码不含颜色字面量', () => {
        const source = readFileSync(TABS_PATH, 'utf8');
        expect(source).not.toMatch(HEX_LITERAL);
        expect(source).not.toMatch(FUNC_LITERAL);
    });
});

describe('Tabs settle 落点缓存', () => {
    // 两用例的 labels 必须不同：measuredCache 是模块级 Map，跨用例存活，同文案会互串缓存。
    const SETTLE_OPTIONS = [
        {value: 'left', label: '甲'},
        {value: 'right', label: '乙'},
    ];
    const VARIANT_OPTIONS = [
        {value: 'left', label: '丙'},
        {value: 'right', label: '丁'},
    ];

    beforeEach(() => {
        jest.useFakeTimers();
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    function elementOf(options: typeof SETTLE_OPTIONS, testIDPrefix: string, variant?: 'card'): React.ReactElement {
        return <Tabs options={options} value="left" onChange={() => undefined} testIDPrefix={testIDPrefix} variant={variant} />;
    }

    function mountTabs(options: typeof SETTLE_OPTIONS, testIDPrefix: string, variant?: 'card'): TestRenderer.ReactTestRenderer {
        let tree!: TestRenderer.ReactTestRenderer;
        act(() => {
            tree = TestRenderer.create(elementOf(options, testIDPrefix, variant));
        });
        return tree;
    }

    /** 替身的 useAnimatedStyle 只在渲染时求值：thumbX.value 被赋值后要再渲染一次才能从 style 读到。 */
    function refresh(tree: TestRenderer.ReactTestRenderer, options: typeof SETTLE_OPTIONS, testIDPrefix: string, variant?: 'card'): void {
        act(() => {
            tree.update(elementOf(options, testIDPrefix, variant));
        });
    }

    function fireLayout(tree: TestRenderer.ReactTestRenderer, testIDPrefix: string, value: string, x: number, width: number): void {
        const hits = tree.root.findAll(node => node.props.testID === `${testIDPrefix}-${value}`);
        expect(hits.length).toBeGreaterThan(0);
        act(() => {
            hits[0].props.onLayout({nativeEvent: {layout: {x, width}}});
        });
    }

    /** 滑块落点：同 rowViews 口径，只取 type 为 'View' 的宿主节点（合成组件带同一份 props）。 */
    function thumbOf(tree: TestRenderer.ReactTestRenderer): {x: number; width: number} {
        const thumbs = tree.root.findAll(node => node.props.pointerEvents === 'none' && (node.type as string) === 'View');
        expect(thumbs).toHaveLength(1);
        const style = flattenStyle(thumbs[0]);
        return {x: (style.transform as ReadonlyArray<{translateX: number}>)[0].translateX, width: style.width as number};
    }

    it('settle 后采用过渡期落点并写入缓存：updater 推迟执行时 pending 不被丢弃', () => {
        // 第一次挂载：无缓存，onLayout 走直写路径，建立缓存基线。
        const first = mountTabs(SETTLE_OPTIONS, 'settle-tabs');
        fireLayout(first, 'settle-tabs', 'left', 10, 100);
        fireLayout(first, 'settle-tabs', 'right', 110, 120);
        act(() => {
            first.unmount();
        });

        // 重挂（缓存命中场景）：首帧按缓存落点，150ms 内量到的不同落点进 pending、不采纳。
        const second = mountTabs(SETTLE_OPTIONS, 'settle-tabs');
        expect(thumbOf(second)).toEqual({x: 10, width: 100});
        fireLayout(second, 'settle-tabs', 'left', 20, 90);
        expect(thumbOf(second)).toEqual({x: 10, width: 100});

        // settle 到点：采纳过渡期落点（advance 提交渲染后，再渲染一次让 style 反映新值）。
        act(() => {
            jest.advanceTimersByTime(150);
        });
        refresh(second, SETTLE_OPTIONS, 'settle-tabs');
        expect(thumbOf(second)).toEqual({x: 20, width: 90});
        act(() => {
            second.unmount();
        });

        // 缓存已更新：再次重挂首帧即新落点。
        const third = mountTabs(SETTLE_OPTIONS, 'settle-tabs');
        expect(thumbOf(third)).toEqual({x: 20, width: 90});
        act(() => {
            third.unmount();
        });
    });

    it('cacheKey 含 variant：同文案不同 variant 各存各的落点，互不污染', () => {
        const inline = mountTabs(VARIANT_OPTIONS, 'variant-inline');
        const card = mountTabs(VARIANT_OPTIONS, 'variant-card', 'card');
        fireLayout(inline, 'variant-inline', 'left', 10, 100);
        fireLayout(card, 'variant-card', 'left', 40, 80);
        refresh(inline, VARIANT_OPTIONS, 'variant-inline');
        refresh(card, VARIANT_OPTIONS, 'variant-card', 'card');
        expect(thumbOf(inline)).toEqual({x: 10, width: 100});
        expect(thumbOf(card)).toEqual({x: 40, width: 80});
        act(() => {
            inline.unmount();
            card.unmount();
        });

        // 重挂各取各的缓存：inline 不会拿到 card 的落点，反之亦然。
        const inlineAgain = mountTabs(VARIANT_OPTIONS, 'variant-inline');
        const cardAgain = mountTabs(VARIANT_OPTIONS, 'variant-card', 'card');
        expect(thumbOf(inlineAgain)).toEqual({x: 10, width: 100});
        expect(thumbOf(cardAgain)).toEqual({x: 40, width: 80});
        act(() => {
            inlineAgain.unmount();
            cardAgain.unmount();
        });
    });
});

describe('T-U1 Step 8 新增 token 落在 scheme', () => {
    it('radiusFull 为 999（胶囊全圆角），深浅模式一致', () => {
        expect(Scheme.tokensFor('#007AFF', 'light').radiusFull).toBe(999);
        expect(Scheme.tokensFor('#007AFF', 'dark').radiusFull).toBe(999);
    });

    it.each(['light', 'dark'] as const)('%s 模式的 success / error / warning 容器色对为 spec 固定值，且不随种子色变', mode => {
        for (const seed of ['#007AFF', '#FF0000', '#29FF00']) {
            const t = Scheme.tokensFor(seed, mode);
            expect(t.successContainer).toBe(mode === 'dark' ? '#143D27' : '#E4F6EB');
            expect(t.onSuccessContainer).toBe(mode === 'dark' ? '#8FE3B4' : '#17663C');
            expect(t.errorContainer).toBe(mode === 'dark' ? '#8C1D18' : '#FDECEC');
            expect(t.onErrorContainer).toBe(mode === 'dark' ? '#F9DEDC' : '#9E1C22');
            expect(t.warningContainer).toBe(mode === 'dark' ? '#5B3A00' : '#FFDDB0');
            expect(t.onWarningContainer).toBe(mode === 'dark' ? '#FFDDB0' : '#5B3A00');
        }
    });
});
