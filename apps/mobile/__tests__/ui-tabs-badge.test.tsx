/**
 * T-U1：Tabs / Badge 的色面全部来自主题 token。
 *
 * 行为断言用 sentinel token（mock useTheme 返回各不相同的值）：
 * 组件内写死颜色字面量或接错 token 都会变红；静态断言再兜一层源码无颜色字面量。
 */
import React from 'react';
import {StyleSheet, Text} from 'react-native';
import {readFileSync} from 'fs';
import {join} from 'path';
import {describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Badge} from '@/ui/badge/Badge';
import {Tabs} from '@/ui/tabs/Tabs';
import {Scheme} from '@/ui/theme/scheme';

/** 各 token 一个独立 sentinel 值：断言「来自哪个 token」而不是「来自某个 token」。 */
const SENTINEL = {
    surface: 'sentinel/surface',
    text: 'sentinel/text',
    textSecondary: 'sentinel/textSecondary',
    border: 'sentinel/border',
    radiusFull: 999001,
    primary: 'sentinel/primary',
    onPrimary: 'sentinel/onPrimary',
    primaryContainer: 'sentinel/primaryContainer',
    onPrimaryContainer: 'sentinel/onPrimaryContainer',
    surfaceVariant: 'sentinel/surfaceVariant',
    onSurfaceVariant: 'sentinel/onSurfaceVariant',
    warning: 'sentinel/warning',
    warningContainer: 'sentinel/warningContainer',
    onWarningContainer: 'sentinel/onWarningContainer',
    danger: 'sentinel/danger',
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
        const node = tree.root.findAllByProps({testID: `badge-${tone}-${variant}`}).find(instance => instance.type === 'Text');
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

    it('选中项：文字 text 且加重；自身不画底', () => {
        const tree = renderTabs('sessions');
        const tab = findTab(tree, true);
        expect(flattenStyle(tab).backgroundColor).toBeFalsy();
        const label = tab.findByType(Text);
        expect(flattenStyle(label).color).toBe(SENTINEL.text);
        expect(String(flattenStyle(label).fontWeight)).toBe('600');
    });

    it('未选中项：文字 textSecondary 且不加重', () => {
        const tree = renderTabs('sessions');
        const tab = findTab(tree, false);
        const label = tab.findByType(Text);
        const style = flattenStyle(label);
        expect(style.color).toBe(SENTINEL.textSecondary);
        expect(style.fontWeight).toBeUndefined();
    });

    it('胶囊槽：底色 surfaceVariant、圆角 radiusFull、不画底边；testID 按 prefix-value 生成', () => {
        const tree = renderTabs('workspace');
        expect(findTab(tree, true).props.testID).toBe('chat-tabs-workspace');
        // 胶囊槽是 tab 的父级：host 层（type 'View'）恰有一条 backgroundColor 来自 surfaceVariant 的容器。
        const rowViews = tree.root.findAll(node => flattenStyle(node).backgroundColor === SENTINEL.surfaceVariant && node.type === 'View');
        expect(rowViews).toHaveLength(1);
        expect(flattenStyle(rowViews[0]).borderRadius).toBe(SENTINEL.radiusFull);
        expect(flattenStyle(rowViews[0]).borderBottomWidth).toBeUndefined();
    });

    it('Tabs.tsx 源码不含颜色字面量', () => {
        const source = readFileSync(TABS_PATH, 'utf8');
        expect(source).not.toMatch(HEX_LITERAL);
        expect(source).not.toMatch(FUNC_LITERAL);
    });
});

describe('T-U1 Step 8 新增 token 落在 scheme', () => {
    it('radiusFull 为 999（胶囊全圆角），深浅模式一致', () => {
        expect(Scheme.tokensFor('#007AFF', 'light').radiusFull).toBe(999);
        expect(Scheme.tokensFor('#007AFF', 'dark').radiusFull).toBe(999);
    });

    it.each(['light', 'dark'] as const)('%s 模式的 error / warning 容器色对为 spec 固定值，且不随种子色变', mode => {
        for (const seed of ['#007AFF', '#FF0000', '#29FF00']) {
            const t = Scheme.tokensFor(seed, mode);
            expect(t.errorContainer).toBe(mode === 'dark' ? '#8C1D18' : '#F9DEDC');
            expect(t.onErrorContainer).toBe(mode === 'dark' ? '#F9DEDC' : '#410E0B');
            expect(t.warningContainer).toBe(mode === 'dark' ? '#5B3A00' : '#FFDDB0');
            expect(t.onWarningContainer).toBe(mode === 'dark' ? '#FFDDB0' : '#5B3A00');
        }
    });
});
