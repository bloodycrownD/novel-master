/**
 * ui/icons/line-icons：每个名字都能渲染出可查询的节点，描边色（或实心节点的填充色）取传入的 color。
 * react-native-svg 走 jest.config.js 的全局替身（转发 props 的 View）。
 */
import React from 'react';
import {describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {LineIcon, type LineIconName} from '@/ui/icons/line-icons';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});

/** 全部名字；与 LineIconName 联合类型一一对应（少写一个名字这里会编译不过）。 */
const NAMES = [
    'back', 'chevron', 'dots', 'cpu', 'user', 'folder', 'chat', 'plug', 'sliders', 'search', 'sparkles', 'sort', 'chart', 'cloud', 'database', 'info', 'help', 'bell', 'bell-off', 'sun', 'contrast', 'palette', 'zap', 'branch', 'thought', 'doc', 'shrink', 'layers', 'plus', 'edit', 'copy', 'link', 'trash',
    'refresh', 'book', 'package', 'code', 'upload', 'download', 'import', 'export', 'x', 'globe', 'broom', 'restore', 'cloud-download', 'check', 'key-off',
    'arrow-up', 'arrow-down', 'claude', 'gemma',
] as const satisfies ReadonlyArray<LineIconName>;

const ALL: ReadonlyArray<LineIconName> = NAMES;

function render(name: LineIconName, color = '#FF00AA', size?: number) {
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
        renderer = TestRenderer.create(<LineIcon name={name} color={color} size={size} />);
    });
    return renderer.root;
}

describe('LineIcon', () => {
    it('52 个名字，每个都渲染出带 testID 的 Svg，至少有一个子节点', () => {
        expect(ALL).toHaveLength(52);
        expect(new Set(ALL).size).toBe(52);
        for (const name of ALL) {
            const svg = render(name).findByProps({testID: `line-icon-${name}`});
            expect(svg.children.length).toBeGreaterThan(0);
        }
    });

    it('viewBox 0 0 24 24、描边 1.8、圆头圆角、fill none；尺寸默认 20，可传', () => {
        const svg = render('user').findByProps({testID: 'line-icon-user'});
        expect(svg.props.viewBox).toBe('0 0 24 24');
        expect(svg.props.fill).toBe('none');
        expect(svg.props.strokeWidth).toBe(1.8);
        expect(svg.props.strokeLinecap).toBe('round');
        expect(svg.props.strokeLinejoin).toBe('round');
        expect(svg.props.width).toBe(20);
        expect(svg.props.height).toBe(20);
        const sized = render('user', '#FF00AA', 32).findByProps({testID: 'line-icon-user'});
        expect(sized.props.width).toBe(32);
    });

    it('传入的 color 落在描边上', () => {
        expect(render('chevron').findByProps({testID: 'line-icon-chevron'}).props.stroke).toBe('#FF00AA');
    });

    it('实心节点（风格稿的 .f 类）用 fill=color、不描边', () => {
        const dots = render('dots').findAll(node => typeof node.type === 'string' && node.props.fill === '#FF00AA');
        expect(dots).toHaveLength(3);
        expect(dots.every(node => node.props.stroke === 'none')).toBe(true);
        const filled = (name: LineIconName) => render(name).findAll(node => typeof node.type === 'string' && node.props.fill === '#FF00AA');
        expect(filled('contrast')).toHaveLength(1);
        expect(filled('palette')).toHaveLength(3);
    });

    it('换一个 color 就换一版描边', () => {
        expect(render('user', '#123456').findByProps({testID: 'line-icon-user'}).props.stroke).toBe('#123456');
    });
});
