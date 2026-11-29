/**
 * ui/sheet/IconPickerSheet：挂载时机、搜索过滤、网格选择与高亮、自定义入口。
 */
import React from 'react';
import {describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {TouchableRipple} from 'react-native-paper';
import {Modal, TextInput as RNTextInput} from 'react-native';
import {IconPickerSheet} from '@/ui/sheet/IconPickerSheet';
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

const names = ['ab-testing', 'abacus', 'account', 'target', 'zip-box'];

function renderSheet(props: Partial<React.ComponentProps<typeof IconPickerSheet>> = {}) {
    const onClose = jest.fn();
    const onSelectIcon = jest.fn();
    const onSelectCustom = jest.fn();
    let renderer!: TestRenderer.ReactTestRenderer;
    const render = (visible: boolean) => (
        <UiHost>
            <IconPickerSheet
                visible={visible}
                title="选择图标"
                names={names}
                searchPlaceholder="搜索图标"
                sectionLabel="Material 图标"
                customLabel="自定义图标…"
                onSelectIcon={onSelectIcon}
                onSelectCustom={onSelectCustom}
                onClose={onClose}
                testID="icon-picker"
                {...props}
            />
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
    return {renderer, onClose, onSelectIcon, onSelectCustom, update};
}

/** 网格里的图标格子（带 testID 且可点的那层）。 */
function cells(renderer: TestRenderer.ReactTestRenderer) {
    return renderer.root.findAll(
        node =>
            typeof node.props.testID === 'string' &&
            node.props.testID.startsWith('icon-picker-icon-') &&
            typeof node.props.onPress === 'function',
    );
}

describe('IconPickerSheet', () => {
    it('不可见时不渲染任何东西', () => {
        const {renderer, update} = renderSheet();
        update(false);
        expect(renderer.root.findAllByType(Modal)).toHaveLength(0);
    });

    it('可见时挂在透明 Modal 里，渲染标题、搜索框、小节标题与自定义入口', () => {
        const {renderer} = renderSheet();
        const modal = renderer.root.findByType(Modal);
        expect(modal.props.transparent).toBe(true);
        expect(modal.props.statusBarTranslucent).toBe(true);
        const text = treeText(renderer.root);
        expect(text).toContain('选择图标');
        expect(text).toContain('Material 图标');
        expect(text).toContain('自定义图标…');
        renderer.root.findByProps({testID: 'icon-picker-search'});
    });

    it('搜索框过滤图标名，清空后恢复全量', () => {
        const {renderer} = renderSheet();
        expect(cells(renderer).length).toBe(names.length);

        act(() => {
            renderer.root.findByType(RNTextInput).props.onChangeText('acc');
        });
        expect(cells(renderer).map(node => node.props.testID)).toEqual(['icon-picker-icon-account']);

        act(() => {
            renderer.root.findByType(RNTextInput).props.onChangeText('  ');
        });
        expect(cells(renderer).length).toBe(names.length);
    });

    it('点格子回调对应图标名；点自定义入口回调 onSelectCustom', () => {
        const {renderer, onSelectIcon, onSelectCustom} = renderSheet();
        const target = cells(renderer).find(node => node.props.testID === 'icon-picker-icon-target');
        act(() => {
            target?.props.onPress();
        });
        expect(onSelectIcon).toHaveBeenCalledWith('target');
        expect(onSelectCustom).not.toHaveBeenCalled();

        act(() => {
            renderer.root.findByProps({testID: 'icon-picker-custom'}).props.onPress();
        });
        expect(onSelectCustom).toHaveBeenCalledTimes(1);
    });

    it('selected 命中的格子高亮（accessibilityState.selected）', () => {
        const {renderer} = renderSheet({selected: 'account'});
        const active = cells(renderer).filter(node => node.props.accessibilityState?.selected === true);
        expect(active.map(node => node.props.testID)).toEqual(['icon-picker-icon-account']);
    });

    it('自定义入口是底部单独一行（可点），返回键走 onClose', () => {
        const {renderer, onClose} = renderSheet();
        const custom = renderer.root.findByProps({testID: 'icon-picker-custom'});
        expect(custom.type).toBe(TouchableRipple);
        act(() => {
            renderer.root.findByType(Modal).props.onRequestClose();
        });
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('格子与自定义入口的颜色取 token：高亮底 primaryContainer', () => {
        const {renderer} = renderSheet({selected: 'account'});
        const active = cells(renderer).find(node => node.props.testID === 'icon-picker-icon-account');
        expect(active?.props.style).toEqual(
            expect.arrayContaining([expect.objectContaining({backgroundColor: UI_TOKENS.primaryContainer})]),
        );
    });
});
