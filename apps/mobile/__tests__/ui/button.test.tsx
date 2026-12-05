/**
 * ui/button：Button 的色调映射与事件、IconButton 的选中/危险/禁用配色。
 */
import React from 'react';
import {describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Button as PaperButton, IconButton as PaperIconButton} from 'react-native-paper';
import {Button} from '@/ui/button/Button';
import {IconButton} from '@/ui/button/IconButton';
import {UI_TOKENS, UiHost, treeText} from '../helpers/ui-test-utils';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});

function render(node: React.ReactElement) {
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
        renderer = TestRenderer.create(<UiHost>{node}</UiHost>);
    });
    return renderer.root.findByType(PaperButton);
}

describe('Button', () => {
    it('contained 主色：底 primary、字 onPrimary，文字原样、不大写，点击触发 onPress', () => {
        const onPress = jest.fn();
        const button = render(<Button onPress={onPress}>新建</Button>);
        expect(button.props.buttonColor).toBe(UI_TOKENS.primary);
        expect(button.props.textColor).toBe(UI_TOKENS.onPrimary);
        expect(button.props.mode).toBe('contained');
        expect(treeText(button)).toBe('新建');
        act(() => {
            button.props.onPress();
        });
        expect(onPress).toHaveBeenCalledTimes(1);
        expect(button.props.onPress).toBeDefined();
    });

    it('禁用时卸掉处理器', () => {
        const button = render(<Button disabled onPress={() => {}}>保存</Button>);
        expect(button.props.disabled).toBe(true);
        expect(button.props.onPress).toBeUndefined();
    });

    it('contained 危险色与中性色各自映射', () => {
        const danger = render(<Button tone="danger" onPress={() => {}}>删除</Button>);
        expect(danger.props.buttonColor).toBe(UI_TOKENS.danger);
        expect(danger.props.textColor).toBe(UI_TOKENS.alwaysWhite);

        const neutral = render(<Button tone="neutral" onPress={() => {}}>取消</Button>);
        expect(neutral.props.buttonColor).toBe(UI_TOKENS.surfaceVariant);
        expect(neutral.props.textColor).toBe(UI_TOKENS.onSurfaceVariant);
    });

    it('foreground：指定后覆盖按色调算出的字色', () => {
        expect(render(<Button mode="text" tone="neutral" foreground={UI_TOKENS.textTertiary} onPress={() => {}}>取消</Button>).props.textColor).toBe(UI_TOKENS.textTertiary);
    });

    it('text / outlined 模式没有底色，字色跟色调；中性时用 text', () => {
        const text = render(<Button mode="text" tone="danger" onPress={() => {}}>删除</Button>);
        expect(text.props.buttonColor).toBeUndefined();
        expect(text.props.textColor).toBe(UI_TOKENS.danger);

        const neutralText = render(<Button mode="text" tone="neutral" onPress={() => {}}>取消</Button>);
        expect(neutralText.props.textColor).toBe(UI_TOKENS.text);

        const outlined = render(<Button mode="outlined" onPress={() => {}}>保存</Button>);
        expect(outlined.props.buttonColor).toBeUndefined();
        expect(outlined.props.textColor).toBe(UI_TOKENS.primary);
    });

    it('loading、disabled、图标与无障碍文案透传', () => {
        const button = render(<Button onPress={() => {}} icon="plus" loading disabled accessibilityLabel="新建项目">新建</Button>);
        expect(button.props.loading).toBe(true);
        expect(button.props.disabled).toBe(true);
        expect(button.props.icon).toBe('plus');
        expect(button.props.accessibilityLabel).toBe('新建项目');
    });
});

type IconOverrides = Partial<Pick<React.ComponentProps<typeof IconButton>, 'icon' | 'selected' | 'tone' | 'disabled' | 'onPress'>>;

describe('IconButton', () => {
    function renderIcon(props: IconOverrides = {}) {
        let renderer!: TestRenderer.ReactTestRenderer;
        const onPress = props.onPress ?? (() => {});
        act(() => {
            renderer = TestRenderer.create(<UiHost><IconButton icon={props.icon ?? 'close'} accessibilityLabel="关闭" {...props} onPress={onPress} /></UiHost>);
        });
        return {renderer, icon: renderer.root.findByType(PaperIconButton)};
    }

    it('默认字色 textSecondary、无底色；图标名与朗读文案透传', () => {
        const icon = renderIcon({}).icon;
        expect(icon.props.icon).toBe('close');
        expect(icon.props.iconColor).toBe(UI_TOKENS.textSecondary);
        expect(icon.props.containerColor).toBeUndefined();
        expect(icon.props.accessibilityLabel).toBe('关闭');
    });

    it('选中态：primaryContainer 底 + onPrimaryContainer 图标', () => {
        const icon = renderIcon({selected: true}).icon;
        expect(icon.props.containerColor).toBe(UI_TOKENS.primaryContainer);
        expect(icon.props.iconColor).toBe(UI_TOKENS.onPrimaryContainer);
    });

    it('危险色调用 danger；禁用用 textTertiary 并真的禁用', () => {
        expect(renderIcon({tone: 'danger'}).icon.props.iconColor).toBe(UI_TOKENS.danger);
        const disabled = renderIcon({tone: 'danger', disabled: true});
        expect(disabled.icon.props.iconColor).toBe(UI_TOKENS.textTertiary);
        expect(disabled.icon.props.disabled).toBe(true);
        // 禁用态连处理器都不挂。
        expect(disabled.icon.props.onPress).toBeUndefined();
    });

    it('点击触发 onPress', () => {
        const onPress = jest.fn();
        const {renderer} = renderIcon({onPress});
        act(() => {
            renderer.root.findByType(PaperIconButton).props.onPress();
        });
        expect(onPress).toHaveBeenCalledTimes(1);
    });

    it('字体里不存在的图标名兜底成固定图标，不把问号交给底层', () => {
        // playlist-edit-check 不在 @react-native-vector-icons/material-design-icons 的字体里。
        expect(renderIcon({icon: 'playlist-edit-check'}).icon.props.icon).toBe('help-circle-outline');
        expect(renderIcon({icon: 'checkbox-marked-outline'}).icon.props.icon).toBe('checkbox-marked-outline');
    });
});
