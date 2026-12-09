/**
 * ui/dialog：确认框与文本输入框的渲染、回调、配色、校验。
 */
import React from 'react';
import {describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Modal, StyleSheet, Text, TextInput, View} from 'react-native';
import {Button as PaperButton} from 'react-native-paper';
import {AppDialog} from '@/ui/dialog/AppDialog';
import {ConfirmDialog} from '@/ui/dialog/ConfirmDialog';
import {TextInputDialog} from '@/ui/dialog/TextInputDialog';
import {coreT} from '@/lib/utils/i18n/core';
import {UI_TOKENS, UiHost, treeText} from '../helpers/ui-test-utils';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});

function findByText(renderer: TestRenderer.ReactTestRenderer, label: string) {
    return renderer.root.findAllByType(PaperButton).find(n => treeText(n) === label);
}

/** 卡片本体（testID 挂在它上面）的样式（数组拍平）。 */
function cardStyleOf(renderer: TestRenderer.ReactTestRenderer, testID: string) {
    // 同一个 testID 也出现在把它当 prop 往下传的合成节点上，要找的是带样式的宿主 View。
    const host = renderer.root.findAllByProps({testID}).find(n => n.type === View);
    return StyleSheet.flatten(host?.props.style) as Record<string, unknown>;
}

/** 遮罩：整个弹窗窗口里唯一带 accessibilityRole="button" 的 RN Pressable 合成节点。 */
function scrimOf(renderer: TestRenderer.ReactTestRenderer) {
    return renderer.root.find(n => n.props.accessibilityRole === 'button' && typeof n.props.onPress === 'function' && n.type !== PaperButton);
}

describe('AppDialog（居中弹窗卡片）', () => {
    it('卡片圆角取 token、标题 17 号半粗；内容原样放进去', () => {
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(
                <UiHost>
                    <AppDialog visible title="新建项目" onDismiss={jest.fn()} testID="card">
                        <Text>正文</Text>
                    </AppDialog>
                </UiHost>,
            );
        });
        expect(cardStyleOf(renderer, 'card').backgroundColor).toBe(UI_TOKENS.surfaceElevated);
        expect(cardStyleOf(renderer, 'card').borderRadius).toBe(UI_TOKENS.dialogCornerRadius);
        const title = renderer.root.findByProps({accessibilityRole: 'header'});
        expect(treeText(title)).toBe('新建项目');
        expect(StyleSheet.flatten(title.props.style).fontSize).toBe(17);
        expect(treeText(renderer.root)).toContain('正文');
    });
});

describe('ConfirmDialog', () => {
    const setup = (props: Partial<React.ComponentProps<typeof ConfirmDialog>> = {}) => {
        const onConfirm = jest.fn();
        const onCancel = jest.fn();
        let renderer!: TestRenderer.ReactTestRenderer;
        const render = (visible: boolean) => (
            <UiHost>
                <ConfirmDialog visible={visible} title="删除项目？" message="此操作不可恢复。" onConfirm={onConfirm} onCancel={onCancel} testID="confirm" {...props} />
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
        expect(renderer.root.findAllByType(Modal)).toHaveLength(1);
        update(false);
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
            scrimOf(renderer).props.onPress();
        });
        expect(onCancel).toHaveBeenCalledTimes(2);
    });

    it('配色取 token：确认键是主色或 danger 实心钮，取消键是文字钮，卡片 surfaceElevated', () => {
        const plain = setup({confirmLabel: '确定', cancelLabel: '取消'}).renderer;
        expect(findByText(plain, '确定')?.props.buttonColor).toBe(UI_TOKENS.primary);
        expect(findByText(plain, '确定')?.props.textColor).toBe(UI_TOKENS.alwaysWhite);
        expect(findByText(plain, '确定')?.props.mode).toBe('contained');
        expect(findByText(plain, '取消')?.props.mode).toBe('text');
        expect(findByText(plain, '取消')?.props.textColor).toBe(UI_TOKENS.text);

        const danger = setup({confirmLabel: '确定', cancelLabel: '取消', danger: true}).renderer;
        expect(findByText(danger, '确定')?.props.buttonColor).toBe(UI_TOKENS.danger);
        expect(findByText(danger, '确定')?.props.textColor).toBe(UI_TOKENS.alwaysWhite);
        expect(cardStyleOf(plain, 'confirm').backgroundColor).toBe(UI_TOKENS.surfaceElevated);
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
                <TextInputDialog visible={visible} title="重命名项目" label="名称" initialValue="旧名字" validate={nonEmpty} confirmLabel="保存" onSubmit={onSubmit} onCancel={onCancel} testID="input" {...props} />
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

    const inputOf = (renderer: TestRenderer.ReactTestRenderer) => renderer.root.findByType(TextInput);

    it('初始值回填；改字后提交的是当前输入', () => {
        const {renderer, onSubmit} = setup();
        expect(inputOf(renderer).props.value).toBe('旧名字');

        act(() => {
            inputOf(renderer).props.onChangeText('新名字');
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
        expect(cardStyleOf(renderer, 'input').borderRadius).toBe(UI_TOKENS.dialogCornerRadius);
    });

    it('校验不过时显示错误、输入框描 danger 边、提交键置灰；改回合法即可提交', () => {
        const {renderer, onSubmit} = setup();
        act(() => {
            inputOf(renderer).props.onChangeText('   ');
        });
        expect(treeText(renderer.root)).toContain('名称不能为空');
        expect(cardStyleOf(renderer, 'input-field').borderColor).toBe(UI_TOKENS.danger);
        expect(findByText(renderer, '保存')?.props.disabled).toBe(true);
        act(() => {
            inputOf(renderer).props.onSubmitEditing?.();
        });
        expect(onSubmit).not.toHaveBeenCalled();

        act(() => {
            inputOf(renderer).props.onChangeText('合法');
        });
        expect(treeText(renderer.root)).not.toContain('名称不能为空');
        expect(findByText(renderer, '保存')?.props.disabled).toBe(false);
        act(() => {
            findByText(renderer, '保存')?.props.onPress();
        });
        expect(onSubmit).toHaveBeenCalledWith('合法');
    });

    it('刚打开时是空的：不描红、不出红字，只是确认键置灰；动过输入后清空才报红', () => {
        const {renderer, onSubmit} = setup({initialValue: ''});
        expect(treeText(renderer.root)).not.toContain('名称不能为空');
        expect(cardStyleOf(renderer, 'input-field').borderColor).toBe('transparent');
        expect(findByText(renderer, '保存')?.props.disabled).toBe(true);

        act(() => {
            inputOf(renderer).props.onChangeText('a');
        });
        expect(findByText(renderer, '保存')?.props.disabled).toBe(false);
        act(() => {
            inputOf(renderer).props.onChangeText('');
        });
        expect(treeText(renderer.root)).toContain('名称不能为空');
        expect(cardStyleOf(renderer, 'input-field').borderColor).toBe(UI_TOKENS.danger);
        expect(findByText(renderer, '保存')?.props.disabled).toBe(true);
        expect(onSubmit).not.toHaveBeenCalled();
    });

    it('不传 validate 也拦空输入：空着不能提交（侧边栏新建项目这类调用方不必自己写非空校验）', () => {
        const onSubmit = jest.fn();
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(
                <UiHost>
                    <TextInputDialog visible title="新建项目" confirmLabel="创建" onSubmit={onSubmit} onCancel={jest.fn()} />
                </UiHost>,
            );
        });
        expect(findByText(renderer, '创建')?.props.disabled).toBe(true);
        // 报错文案走 core i18n catalog（coreT 解析后的中文），断言随同一份 catalog 解析。
        expect(treeText(renderer.root)).not.toContain(coreT({key: 'ui.common.input_required'}));
        act(() => {
            inputOf(renderer).props.onChangeText('  ');
        });
        expect(treeText(renderer.root)).toContain(coreT({key: 'ui.common.input_required'}));
        act(() => {
            inputOf(renderer).props.onChangeText('我的项目');
        });
        expect(findByText(renderer, '创建')?.props.disabled).toBe(false);
        act(() => {
            findByText(renderer, '创建')?.props.onPress();
        });
        expect(onSubmit).toHaveBeenCalledWith('我的项目');
    });

    it('填充式输入框：未聚焦是浅底无边，聚焦时描主色边、底色带主色，失焦还原', () => {
        const {renderer} = setup();
        expect(cardStyleOf(renderer, 'input-field').borderColor).toBe('transparent');
        expect(cardStyleOf(renderer, 'input-field').backgroundColor).toBe(UI_TOKENS.surfaceVariant);
        expect(cardStyleOf(renderer, 'input-field').borderRadius).toBe(UI_TOKENS.fieldCornerRadius);

        act(() => {
            inputOf(renderer).props.onFocus();
        });
        expect(cardStyleOf(renderer, 'input-field').borderColor).toBe(UI_TOKENS.primary);

        act(() => {
            inputOf(renderer).props.onBlur();
        });
        expect(cardStyleOf(renderer, 'input-field').borderColor).toBe('transparent');
    });

    it('取消与关闭回调 onCancel；重新打开时回到初始值', () => {
        const {renderer, onSubmit, onCancel, update} = setup();
        act(() => {
            inputOf(renderer).props.onChangeText('临时');
        });
        act(() => {
            findByText(renderer, '取消')?.props.onPress();
        });
        expect(onCancel).toHaveBeenCalledTimes(1);
        expect(onSubmit).not.toHaveBeenCalled();
        act(() => {
            scrimOf(renderer).props.onPress();
        });
        expect(onCancel).toHaveBeenCalledTimes(2);

        update(false);
        update(true);
        expect(inputOf(renderer).props.value).toBe('旧名字');
    });

    it('输入框配色取 token', () => {
        const {renderer} = setup();
        const input = inputOf(renderer).props;
        expect(StyleSheet.flatten(input.style).color).toBe(UI_TOKENS.text);
        expect(input.placeholderTextColor).toBe(UI_TOKENS.textTertiary);
        expect(input.selectionColor).toBe(UI_TOKENS.primary);
    });

    it('secureTextEntry：传了透传给输入框，不传时不遮挡', () => {
        expect(inputOf(setup({secureTextEntry: true}).renderer).props.secureTextEntry).toBe(true);
        expect(inputOf(setup().renderer).props.secureTextEntry).toBe(false);
    });
});
