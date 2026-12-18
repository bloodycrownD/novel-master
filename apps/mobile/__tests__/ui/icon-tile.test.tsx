/**
 * ui/icon-tile：图标块的尺寸、取色（主题色 / 按名称 / danger）、bare 与自定义节点；NameTint 的稳定性；
 * ListCard 改为引用 IconTile 后的回归。paper IconButton 经 UiHost 渲染，主题取真实浅色 token。
 */
import React from 'react';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {StyleSheet, Text, View} from 'react-native';
import {IconButton} from 'react-native-paper';
import {describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act, type ReactTestInstance} from 'react-test-renderer';
import {IconTile} from '@/ui/icon-tile/IconTile';
import {NameTint} from '@/lib/logic/icon-tile/name-tint';
import {ListCard} from '@/ui/list-card/ListCard';
import type {LineIconName} from '@/ui/icons/line-icons';
import {Scheme} from '@/ui/theme/scheme';
import {UI_TOKENS, UiHost, treeText} from '../helpers/ui-test-utils';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});

function render(element: React.ReactElement): TestRenderer.ReactTestRenderer {
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
        renderer = TestRenderer.create(<UiHost>{element}</UiHost>);
    });
    return renderer;
}

function styleOf(node: ReactTestInstance) {
    return StyleSheet.flatten(node.props.style);
}

function renderTile(props: {icon?: string | React.ReactNode; line?: LineIconName; tintByName?: string; danger?: boolean; bare?: boolean}) {
    const renderer = render(<IconTile {...props} />);
    const child = renderer.root.findByType(IconTile).children[0];
    if (typeof child === 'string') {
        throw new Error('IconTile 子节点不应为字符串');
    }
    return {renderer, root: child};
}

describe('NameTint', () => {
    it('同一个名字在同一个主题色下取色稳定，格式是 #RRGGBB', () => {
        const first = NameTint.accent('#3A87FD', '智普');
        expect(NameTint.accent('#3A87FD', '智普')).toBe(first);
        expect(first).toMatch(/^#[0-9A-Fa-f]{6}$/);
    });

    it('不同名字取到不同的强调色', () => {
        const p = UI_TOKENS.primary;
        expect(NameTint.accent(p, 'glm-5.3')).not.toBe(NameTint.accent(p, '智普'));
    });
});

describe('IconTile', () => {
    it('默认：主题色 18% 浅底、40×40、圆角 12，图标 20 染主题色', () => {
        const {root} = renderTile({icon: 'cpu'});
        expect(root.type).toBe(View);
        const style = styleOf(root);
        expect(style.backgroundColor).toBe(Scheme.withAlpha(UI_TOKENS.primary, 0.18));
        expect(style.width).toBe(40);
        expect(style.height).toBe(40);
        expect(style.borderRadius).toBe(12);
        const button = root.findByType(IconButton);
        expect(button.props.iconColor).toBe(UI_TOKENS.primary);
        expect(button.props.size).toBe(20);
    });

    it('tintByName：底色与图标色都按名称取', () => {
        const {root} = renderTile({icon: 'cpu', tintByName: '智普'});
        const accent = NameTint.accent(UI_TOKENS.primary, '智普');
        expect(styleOf(root).backgroundColor).toBe(Scheme.withAlpha(accent, 0.18));
        expect(root.findByType(IconButton).props.iconColor).toBe(accent);
    });

    it('danger：图标染 danger，底色是 danger 的 18%', () => {
        const {root} = renderTile({icon: 'delete', danger: true});
        expect(root.findByType(IconButton).props.iconColor).toBe(UI_TOKENS.danger);
        expect(styleOf(root).backgroundColor).toBe(Scheme.withAlpha(UI_TOKENS.danger, 0.18));
    });

    it('danger 优先于 tintByName', () => {
        const {root} = renderTile({icon: 'delete', danger: true, tintByName: '智普'});
        expect(root.findByType(IconButton).props.iconColor).toBe(UI_TOKENS.danger);
        expect(styleOf(root).backgroundColor).toBe(Scheme.withAlpha(UI_TOKENS.danger, 0.18));
    });

    it('bare：无底色、24×24，图标 22', () => {
        const {root} = renderTile({icon: 'magnify', bare: true});
        const style = styleOf(root);
        expect(style.backgroundColor).toBeUndefined();
        expect(style.width).toBe(24);
        expect(style.height).toBe(24);
        expect(root.findByType(IconButton).props.size).toBe(22);
    });

    it('danger 的 bare 也不设底色', () => {
        const {root} = renderTile({icon: 'delete', danger: true, bare: true});
        expect(styleOf(root).backgroundColor).toBeUndefined();
        expect(root.findByType(IconButton).props.iconColor).toBe(UI_TOKENS.danger);
    });

    it('自定义节点原样渲染，不渲染 paper IconButton', () => {
        const {root} = renderTile({icon: <Text>😀</Text>});
        expect(treeText(root.findByType(Text))).toBe('😀');
        expect(root.findAllByType(IconButton).length).toBe(0);
    });

    it('line：渲染单线图标，描边是强调色、尺寸 20（bare 22），不再套 paper IconButton', () => {
        const {root} = renderTile({line: 'cpu'});
        const svg = root.findByProps({testID: 'line-icon-cpu'});
        expect(svg.props.stroke).toBe(UI_TOKENS.primary);
        expect(svg.props.width).toBe(20);
        expect(svg.props.strokeWidth).toBe(1.8);
        expect(root.findAllByType(IconButton).length).toBe(0);
        const bare = renderTile({line: 'cpu', bare: true}).root;
        expect(bare.findByProps({testID: 'line-icon-cpu'}).props.width).toBe(22);
    });

    it('line 的取色顺序同 paper 图标：danger 优先于 tintByName，再是主题色', () => {
        expect(renderTile({line: 'plug', tintByName: '智普'}).root.findByProps({testID: 'line-icon-plug'}).props.stroke).toBe(NameTint.accent(UI_TOKENS.primary, '智普'));
        expect(renderTile({line: 'plug', danger: true, tintByName: '智普'}).root.findByProps({testID: 'line-icon-plug'}).props.stroke).toBe(UI_TOKENS.danger);
        expect(renderTile({line: 'trash', danger: true, bare: true}).root.findByProps({testID: 'line-icon-trash'}).props.stroke).toBe(UI_TOKENS.danger);
    });
});

describe('ListCard', () => {
    it('图标块经 IconTile 按名称取色', () => {
        const accent = NameTint.accent(UI_TOKENS.primary, '智普');
        const renderer = render(<ListCard testID="lc" accessibilityLabel="x" onPress={jest.fn()} icon="cpu" tintByName="智普" title="t" />);
        const soft = Scheme.withAlpha(accent, 0.18);
        expect(renderer.root.findAll(node => node.type === View && styleOf(node).backgroundColor === soft).length).toBeGreaterThan(0);
    });

    it('取色逻辑已搬走，ListCard 不再引用 material-color-utilities', () => {
        const source = readFileSync(join(__dirname, '../../src/ui/list-card/ListCard.tsx'), 'utf8');
        expect(source).not.toContain('nameTintCache');
        expect(source).not.toContain('material-color-utilities');
    });
});

describe('静态约束', () => {
    const colorLiteral = /#[0-9a-fA-F]{3,8}\b/;
    const colorCall = /\brgba?\s*\(/;
    const sources = ['src/lib/logic/icon-tile/name-tint.ts', 'src/ui/icon-tile/IconTile.tsx', 'src/ui/list-card/ListCard.tsx'];

    it.each(sources)('%s 不含颜色字面量', file => {
        const source = readFileSync(join(__dirname, '../../', file), 'utf8');
        expect(source).not.toMatch(colorLiteral);
        expect(source).not.toMatch(colorCall);
    });
});
