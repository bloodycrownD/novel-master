/**
 * ui/sheet/ActionSheet：挂载时机、选项与点击、危险/禁用配色。
 */
import React from 'react';
import {describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {TouchableRipple} from 'react-native-paper';
import {Modal, Text as RNText} from 'react-native';
import {ActionSheet} from '@/ui/sheet/ActionSheet';
import {UI_TOKENS, UiHost, treeText} from '../helpers/ui-test-utils';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});

jest.mock('react-native-reanimated', () => {
    const actual = jest.requireActual('react-native-reanimated') as typeof import('react-native-reanimated');
    actual.withTiming = (value, _config, finished) => {
        finished?.(true);
        return value;
    };
    return actual;
});

const items = [
    {label: '重命名', action: 'rename'},
    {label: '复制项目', action: 'copy'},
    {label: '删除', action: 'delete', danger: true},
    {label: '不可用', action: 'blocked', disabled: true},
];

function renderSheet(props: Partial<React.ComponentProps<typeof ActionSheet>> = {}) {
    const onClose = jest.fn();
    const onSelect = jest.fn();
    let renderer!: TestRenderer.ReactTestRenderer;
    const render = (visible: boolean) => (
        <UiHost>
            <ActionSheet visible={visible} title="菜单标题" items={items} onClose={onClose} onSelect={onSelect} {...props} />
        </UiHost>
    );
    act(() => {
        renderer = TestRenderer.create(render(true));
    });
    const update = (visible: boolean) => {
        act(() => {
            renderer.update(render(visible));
        });
    };
    return {renderer, onClose, onSelect, update};
}

function rippleByLabel(renderer: TestRenderer.ReactTestRenderer, label: string) {
    return renderer.root.findAllByType(TouchableRipple).find(n => treeText(n) === label);
}

function labelColor(renderer: TestRenderer.ReactTestRenderer, label: string) {
    const text = rippleByLabel(renderer, label)?.findByType(RNText);
    if (!text) {
        throw new Error(`找不到选项「${label}」的文字`);
    }
    // paper Text 把自己的样式与传入样式合成数组下发到原生 Text，逐层展开找 color。
    const colors: string[] = [];
    const collect = (style: unknown) => {
        if (Array.isArray(style)) {
            style.forEach(collect);
        } else if (style && typeof style === 'object' && 'color' in style) {
            colors.push((style as {color: string}).color);
        }
    };
    collect(text.props.style);
    return colors[colors.length - 1];
}

describe('ActionSheet', () => {
    it('不可见时不渲染任何东西', () => {
        const {renderer, update} = renderSheet();
        update(false);
        expect(renderer.root.findAllByType(Modal)).toHaveLength(0);
    });

    it('可见时渲染标题、全部选项和取消项，容器在透明 Modal 里', () => {
        const {renderer} = renderSheet();
        const modal = renderer.root.findByType(Modal);
        expect(modal.props.transparent).toBe(true);
        const text = treeText(renderer.root);
        expect(text).toContain('菜单标题');
        for (const item of items) {
            expect(text).toContain(item.label);
        }
        expect(text).toContain('取消');
    });

    it('点选项先关闭再回调 action；禁用项不响应', () => {
        const {renderer, onClose, onSelect} = renderSheet();
        const rename = rippleByLabel(renderer, '重命名');
        act(() => {
            rename?.props.onPress();
        });
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(onSelect).toHaveBeenCalledWith('rename');

        const blocked = rippleByLabel(renderer, '不可用');
        expect(blocked?.props.disabled).toBe(true);
        // 禁用靠 TouchableRipple 的 disabled 生效，处理器本身还在。
        expect(blocked?.props.disabled).toBe(true);
        expect(blocked?.props.onPress).toBeDefined();
    });

    it('点取消只关闭，不回调 action', () => {
        const {renderer, onClose, onSelect} = renderSheet();
        act(() => {
            rippleByLabel(renderer, '取消')?.props.onPress();
        });
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(onSelect).not.toHaveBeenCalled();
    });

    it('选项配色只取 token：普通 text、危险 danger、禁用 textTertiary', () => {
        const {renderer} = renderSheet();
        expect(labelColor(renderer, '重命名')).toBe(UI_TOKENS.text);
        expect(labelColor(renderer, '删除')).toBe(UI_TOKENS.danger);
        expect(labelColor(renderer, '不可用')).toBe(UI_TOKENS.textTertiary);
        expect(labelColor(renderer, '取消')).toBe(UI_TOKENS.primary);
    });

    it('不传 title 就没有标题；点遮罩关闭', () => {
        const {renderer, onClose} = renderSheet({title: undefined});
        const modal = renderer.root.findByType(Modal);
        act(() => {
            modal.props.onRequestClose();
        });
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(treeText(renderer.root)).not.toContain('菜单标题');
    });
});
