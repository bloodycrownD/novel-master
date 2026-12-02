/**
 * BottomSheetMenu 子菜单收起语义（cr-fix-spec M11）：子列表里选项后父子菜单一起收起，
 * 子列表的取消只关子级。
 */
import React from 'react';
import {describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Text} from 'react-native';
import {BottomSheetMenu} from '@/ui/sheet/BottomSheetMenu';

jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
}));

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({tokens: {text: '#111', textSecondary: '#666', textTertiary: '#999', border: '#ccc', danger: '#f00'}}),
}));

// ModalShell 经 AppModal 走 RN 原生 Modal，jest 环境渲染不出内容，换透传 View。
jest.mock('@/ui/dialog/AppModal', () => {
    const mockReact = require('react');
    return {
        AppModal: ({children, visible}: {children?: React.ReactNode; visible?: boolean}) =>
            visible ? mockReact.createElement('View', null, children) : null,
    };
});

function render(subMenuVisible: boolean, callbacks: {readonly onSelect: jest.Mock; readonly onClose: jest.Mock; readonly subOnSelect: jest.Mock; readonly subOnClose: jest.Mock}): TestRenderer.ReactTestRenderer {
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
        renderer = TestRenderer.create(
            <BottomSheetMenu
                visible
                title="更多"
                onClose={callbacks.onClose}
                onSelect={callbacks.onSelect}
                items={[
                    {label: '导入', action: 'import', subMenu: {title: '导入', visible: subMenuVisible, items: [{label: 'ZIP 包', action: 'import-zip'}], open: jest.fn(), onSelect: callbacks.subOnSelect, onClose: callbacks.subOnClose}},
                    {label: '导出', action: 'export'},
                ]}
            />,
        );
    });
    return renderer;
}

function pressLabel(renderer: TestRenderer.ReactTestRenderer, label: string): void {
    const text = renderer.root.findAll(node => node.type === Text && node.props.children === label)[0];
    // 文本逐层往上找最近的 Pressable（Text 复合实例与宿主之间隔着一层）。
    let node: TestRenderer.ReactTestInstance | null = text;
    while (node != null && typeof node.props.onPress !== 'function') {
        node = node.parent;
    }
    act(() => {
        node!.props.onPress();
    });
}

describe('BottomSheetMenu — 子菜单收起', () => {
    it('子列表里选项：子菜单与父菜单的 onClose 各调一次，动作经子级 onSelect 分派', () => {
        const callbacks = {onSelect: jest.fn(), onClose: jest.fn(), subOnSelect: jest.fn(), subOnClose: jest.fn()};
        const renderer = render(true, callbacks);
        pressLabel(renderer, 'ZIP 包');
        expect(callbacks.subOnSelect).toHaveBeenCalledTimes(1);
        expect(callbacks.subOnSelect).toHaveBeenCalledWith('import-zip');
        expect(callbacks.subOnClose).toHaveBeenCalledTimes(1);
        expect(callbacks.onClose).toHaveBeenCalledTimes(1);
        expect(callbacks.onSelect).not.toHaveBeenCalled();
    });

    it('子列表的取消只关子级，父菜单不收起', () => {
        const callbacks = {onSelect: jest.fn(), onClose: jest.fn(), subOnSelect: jest.fn(), subOnClose: jest.fn()};
        const renderer = render(true, callbacks);
        pressLabel(renderer, '取消');
        expect(callbacks.subOnClose).toHaveBeenCalledTimes(1);
        expect(callbacks.onClose).not.toHaveBeenCalled();
    });
});
