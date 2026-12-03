/**
 * ui/dialog：确认框与文本输入框的渲染、回调、配色、校验。
 */
import React from 'react';
import {describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Modal} from 'react-native';
import {Button as PaperButton, Dialog, TextInput as PaperTextInput} from 'react-native-paper';
import {ConfirmDialog} from '@/ui/dialog/ConfirmDialog';
import {TextInputDialog} from '@/ui/dialog/TextInputDialog';
import {UI_TOKENS, UiHost, treeText} from '../helpers/ui-test-utils';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});

function findByText(renderer: TestRenderer.ReactTestRenderer, label: string) {
    return renderer.root.findAllByType(PaperButton).find(n => treeText(n) === label);
}

describe('ConfirmDialog', () => {
    const setup = (props: Partial<React.ComponentProps<typeof ConfirmDialog>> = {}) => {
        const onConfirm = jest.fn();
        const onCancel = jest.fn();
        let renderer!: TestRenderer.ReactTestRenderer;
        const render = (visible: boolean) => (
            <UiHost>
                <ConfirmDialog visible={visible} title="删除项目？" message="此操作不可恢复。" onConfirm={onConfirm} onCancel={onCancel} {...props} />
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
        return {renderer, onConfirm, onCancel, update};
    };

    it('不可见时整个卸载', () => {
        const {renderer, update} = setup();
        expect(renderer.root.findAllByType(Dialog)).toHaveLength(1);
        update(false);
        expect(renderer.root.findAllByType(Dialog)).toHaveLength(0);
        expect(renderer.root.findAllByType(Modal)).toHaveLength(0);
        expect(renderer.root.findAllByType(PaperButton)).toHaveLength(0);
    });

    it('挂在独立全屏窗口（透明 RN Modal、含状态栏）里：侧边栏内打开也整屏居中；返回键走取消', () => {
        const {renderer, onCancel} = setup();
        const modal = renderer.root.findByType(Modal);
        expect(modal.props.transparent).toBe(true);
        expect(modal.props.statusBarTranslucent).toBe(true);
        act(() => {
            modal.props.onRequestClose();
        });
        expect(onCancel).toHaveBeenCalledTimes(1);
    });

    it('渲染标题与正文；确定、取消、点遮罩/返回键各走各的回调', () => {
        const {renderer, onConfirm, onCancel} = setup({confirmLabel: '删除', cancelLabel: '取消'});
        const text = treeText(renderer.root);
        expect(text).toContain('删除项目？');
        expect(text).toContain('此操作不可恢复。');

        act(() => {
            findByText(renderer, '删除')?.props.onPress();
        });
        expect(onConfirm).toHaveBeenCalledTimes(1);
        expect(onCancel).not.toHaveBeenCalled();

        act(() => {
            findByText(renderer, '取消')?.props.onPress();
        });
        expect(onCancel).toHaveBeenCalledTimes(1);

        act(() => {
            renderer.root.findByType(Dialog).props.onDismiss();
        });
        expect(onCancel).toHaveBeenCalledTimes(2);
    });

    it('配色取 token：确认键主色或 danger，取消键 onSurfaceVariant，卡片 surfaceElevated', () => {
        const plain = setup({confirmLabel: '确定', cancelLabel: '取消'}).renderer;
        expect(findByText(plain, '确定')?.props.textColor).toBe(UI_TOKENS.primary);
        expect(findByText(plain, '取消')?.props.textColor).toBe(UI_TOKENS.text);

        const danger = setup({confirmLabel: '确定', cancelLabel: '取消', danger: true}).renderer;
        expect(findByText(danger, '确定')?.props.textColor).toBe(UI_TOKENS.danger);
        expect(plain.root.findByType(Dialog).props.style.backgroundColor).toBe(UI_TOKENS.surfaceElevated);
    });
});

describe('TextInputDialog', () => {
    const nonEmpty = (value: string) => (value.trim() ? undefined : '名称不能为空');

    function setup(props: Partial<React.ComponentProps<typeof TextInputDialog>> = {}) {
        const onSubmit = jest.fn();
        const onCancel = jest.fn();
        let renderer!: TestRenderer.ReactTestRenderer;
        const render = (visible: boolean) => (
            <UiHost>
                <TextInputDialog visible={visible} title="重命名项目" label="名称" initialValue="旧名字" validate={nonEmpty} confirmLabel="保存" onSubmit={onSubmit} onCancel={onCancel} {...props} />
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
        return {renderer, onSubmit, onCancel, update};
    }

    it('初始值回填；改字后提交的是当前输入', () => {
        const {renderer, onSubmit} = setup();
        const input = renderer.root.findByType(PaperTextInput);
        expect(input.props.value).toBe('旧名字');

        act(() => {
            input.props.onChangeText('新名字');
        });
        act(() => {
            findByText(renderer, '保存')?.props.onPress();
        });
        expect(onSubmit).toHaveBeenCalledWith('新名字');
    });

    it('与 ConfirmDialog 同款：挂在独立全屏窗口（透明 RN Modal）里', () => {
        const {renderer} = setup();
        const modal = renderer.root.findByType(Modal);
        expect(modal.props.transparent).toBe(true);
        expect(modal.props.statusBarTranslucent).toBe(true);
    });

    it('校验不过时显示错误、提交键置灰；改回合法即可提交', () => {
        const {renderer, onSubmit} = setup();
        act(() => {
            renderer.root.findByType(PaperTextInput).props.onChangeText('   ');
        });
        expect(treeText(renderer.root)).toContain('名称不能为空');
        expect(findByText(renderer, '保存')?.props.disabled).toBe(true);
        act(() => {
            renderer.root.findByType(PaperTextInput).props.onSubmitEditing?.();
        });
        expect(onSubmit).not.toHaveBeenCalled();

        act(() => {
            renderer.root.findByType(PaperTextInput).props.onChangeText('合法');
        });
        expect(treeText(renderer.root)).not.toContain('名称不能为空');
        expect(findByText(renderer, '保存')?.props.disabled).toBe(false);
        act(() => {
            findByText(renderer, '保存')?.props.onPress();
        });
        expect(onSubmit).toHaveBeenCalledWith('合法');
    });

    it('取消与关闭回调 onCancel；重新打开时回到初始值', () => {
        const {renderer, onSubmit, onCancel, update} = setup();
        act(() => {
            renderer.root.findByType(PaperTextInput).props.onChangeText('临时');
        });
        act(() => {
            findByText(renderer, '取消')?.props.onPress();
        });
        expect(onCancel).toHaveBeenCalledTimes(1);
        expect(onSubmit).not.toHaveBeenCalled();

        update(false);
        update(true);
        expect(renderer.root.findByType(PaperTextInput).props.value).toBe('旧名字');
    });

    it('输入框配色取 token', () => {
        const {renderer} = setup();
        const input = renderer.root.findByType(PaperTextInput).props;
        expect(input.textColor).toBe(UI_TOKENS.text);
        expect(input.activeOutlineColor).toBe(UI_TOKENS.primary);
        expect(input.outlineColor).toBe(UI_TOKENS.outline);
    });

    it('secureTextEntry：传了透传给输入框，不传时不遮挡', () => {
        expect(setup({secureTextEntry: true}).renderer.root.findAllByType(PaperTextInput)[0].props.secureTextEntry).toBe(true);
        expect(setup().renderer.root.findAllByType(PaperTextInput)[0].props.secureTextEntry).toBe(false);
    });
});
