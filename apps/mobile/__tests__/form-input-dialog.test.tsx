/**
 * FormInputDialog（多字段表单弹窗）：
 * - 多字段渲染 + 可选字段带「可选」灰字标签
 * - 必填空值拦提交（确认不可点）
 * - validate 失败位：对应字段描红、下方显示原因、确认不执行 onSubmit；改对了就放行
 * - 确认收到逐字段 trim 后的值；取消不提交
 */
import React from 'react';
import {describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {StyleSheet, TextInput} from 'react-native';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual('react-native-safe-area-context') as typeof import('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

import {DialogField} from '@/ui/dialog/TextInputDialog';
import {FormInputDialog, type FormInputProblem} from '@/ui/dialog/FormInputDialog';
import {UI_TOKENS, UiHost, treeText} from './helpers/ui-test-utils';

const FIELDS = [
    {label: '模型 ID', placeholder: '如 gpt-4o', autoCapitalize: 'none' as const, monospace: true},
    {label: '模型名称', placeholder: '留空则使用厂商 ID', optional: true},
];

async function renderDialog(props: Partial<React.ComponentProps<typeof FormInputDialog>> = {}) {
    const onSubmit = jest.fn();
    const onCancel = jest.fn();
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(
            <UiHost>
                <FormInputDialog visible title="自定义模型" fields={FIELDS} testID="form-dialog" onSubmit={onSubmit} onCancel={onCancel} {...props} />
            </UiHost>,
        );
    });
    return {renderer, onSubmit, onCancel};
}

function submitOf(renderer: TestRenderer.ReactTestRenderer) {
    return renderer.root.findAllByProps({testID: 'form-dialog-submit'})[0];
}

function inputsOf(renderer: TestRenderer.ReactTestRenderer) {
    return renderer.root.findAllByType(TextInput);
}

describe('DialogField 输入框', () => {
    it('输入框与行尾按钮（显示明文）横向排：按钮贴输入框右侧，不落到输入框下方', async () => {
        let renderer!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            renderer = TestRenderer.create(
                <UiHost>
                    <DialogField testID="f" value="https://example.com" onChangeText={jest.fn()} monospace secureToggle />
                </UiHost>,
            );
        });
        const fieldStyle = StyleSheet.flatten(renderer.root.findByProps({testID: 'f-field'}).props.style);
        expect(fieldStyle.flexDirection).toBe('row');
        // 行尾按钮是输入框的下一个兄弟（同一个容器里），不在它下面另起一行。
        const field = renderer.root.findByProps({testID: 'f-field'});
        expect(field.findAll(n => n.props.testID === 'f-input')[0].parent).toBe(field.findAll(n => n.props.testID === 'f-reveal')[0].parent);
    });

    it('只有一种输入框：不传 multiline 也随内容增高（多行输入、上下留白一致），回车即「完成」并提交', async () => {
        let renderer!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            renderer = TestRenderer.create(
                <UiHost>
                    <DialogField testID="f" value="" onChangeText={jest.fn()} onSubmitEditing={jest.fn()} />
                </UiHost>,
            );
        });
        const input = renderer.root.findByProps({testID: 'f-input'});
        expect(input.props.multiline).toBe(true);
        expect(input.props.numberOfLines).toBeUndefined();
        expect(input.props.blurOnSubmit).toBe(true);
        expect(input.props.returnKeyType).toBe('done');
        const inputStyle = StyleSheet.flatten(input.props.style);
        expect(inputStyle.minHeight).toBeUndefined();
        expect(inputStyle.paddingTop).toBe(inputStyle.paddingBottom);
    });

    it('传 multiline 表示允许换行：回车换成行、键盘不提交', async () => {
        let renderer!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            renderer = TestRenderer.create(
                <UiHost>
                    <DialogField testID="f" value="" onChangeText={jest.fn()} multiline />
                </UiHost>,
            );
        });
        const input = renderer.root.findByProps({testID: 'f-input'});
        expect(input.props.blurOnSubmit).toBe(false);
        expect(input.props.returnKeyType).toBe('default');
    });

    it('遮挡中的密码输入是唯一例外：固定单行（Android 的遮挡输入不支持多行）；点眼睛显示明文后随内容增高', async () => {
        let renderer!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            renderer = TestRenderer.create(
                <UiHost>
                    <DialogField testID="f" value="secret" onChangeText={jest.fn()} secureToggle />
                </UiHost>,
            );
        });
        expect(renderer.root.findByProps({testID: 'f-input'}).props.multiline).toBe(false);
        await act(async () => {
            renderer.root.findByProps({testID: 'f-reveal'}).props.onPress();
        });
        expect(renderer.root.findByProps({testID: 'f-input'}).props.multiline).toBe(true);
    });
});

describe('FormInputDialog', () => {
    it('多字段上下排：两个输入框、可选字段带「可选」灰字；必填空着时确认不可点', async () => {
        const {renderer, onSubmit} = await renderDialog();
        const text = treeText(renderer.root);
        expect(text).toContain('模型 ID');
        expect(text).toContain('模型名称');
        expect(text).toContain('可选');
        expect(inputsOf(renderer)).toHaveLength(2);
        const submit = submitOf(renderer);
        expect(submit.props.disabled).toBe(true);
        expect(onSubmit).not.toHaveBeenCalled();
    });

    it('确认收到逐字段 trim 后的值；可选字段留空照常提交；取消不提交', async () => {
        const {renderer, onSubmit, onCancel} = await renderDialog();
        const inputs = inputsOf(renderer);
        await act(async () => {
            inputs[0].props.onChangeText('  glm-new  ');
        });
        await act(async () => {
            inputs[1].props.onChangeText('新名字');
        });
        await act(async () => {
            submitOf(renderer).props.onPress();
        });
        expect(onSubmit).toHaveBeenCalledTimes(1);
        expect(onSubmit).toHaveBeenCalledWith(['glm-new', '新名字']);
        expect(onCancel).not.toHaveBeenCalled();

        // 名称留空：必填 ID 填了就能提交，空可选字段原样回抛空串
        const {renderer: renderer2, onSubmit: onSubmit2} = await renderDialog();
        await act(async () => {
            inputsOf(renderer2)[0].props.onChangeText('glm-x');
        });
        await act(async () => {
            submitOf(renderer2).props.onPress();
        });
        expect(onSubmit2).toHaveBeenCalledWith(['glm-x', '']);
    });

    it('必填项动了输入但仍是空白：字段描红出「请输入内容」，确认保持不可点', async () => {
        const {renderer, onSubmit} = await renderDialog();
        await act(async () => {
            inputsOf(renderer)[0].props.onChangeText('   ');
        });
        expect(treeText(renderer.root)).toContain('请输入内容');
        // 描红：字段边框取 danger 色
        const field = renderer.root.findByProps({testID: 'form-dialog-field-0-field'});
        expect(JSON.stringify(field.props.style)).toContain(UI_TOKENS.danger);
        expect(submitOf(renderer).props.disabled).toBe(true);
        expect(onSubmit).not.toHaveBeenCalled();
    });

    it('validate 失败位：对应字段描红并在下方显示原因，确认不执行 onSubmit；改对后放行', async () => {
        const validate = (values: string[]): FormInputProblem | undefined => (values[0] === 'glm-5.3' ? {field: 0, message: '这个模型已经在列表里了'} : undefined);
        const {renderer, onSubmit} = await renderDialog({validate});
        await act(async () => {
            inputsOf(renderer)[0].props.onChangeText('glm-5.3');
        });
        const text = treeText(renderer.root);
        expect(text).toContain('这个模型已经在列表里了');
        const field = renderer.root.findByProps({testID: 'form-dialog-field-0-field'});
        expect(JSON.stringify(field.props.style)).toContain(UI_TOKENS.danger);
        expect(submitOf(renderer).props.disabled).toBe(true);
        expect(onSubmit).not.toHaveBeenCalled();

        await act(async () => {
            inputsOf(renderer)[0].props.onChangeText('glm-5.4');
        });
        expect(treeText(renderer.root)).not.toContain('这个模型已经在列表里了');
        expect(submitOf(renderer).props.disabled).toBe(false);
        await act(async () => {
            submitOf(renderer).props.onPress();
        });
        expect(onSubmit).toHaveBeenCalledTimes(1);
    });

    it('取消不提交；visible=false 整个卸载', async () => {
        const {renderer, onSubmit, onCancel} = await renderDialog();
        await act(async () => {
            renderer.root.findAllByProps({testID: 'form-dialog-cancel'})[0].props.onPress();
        });
        expect(onCancel).toHaveBeenCalledTimes(1);
        expect(onSubmit).not.toHaveBeenCalled();

        let renderer2!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            renderer2 = TestRenderer.create(<UiHost><FormInputDialog visible={false} title="t" fields={FIELDS} testID="form-dialog" onSubmit={jest.fn()} onCancel={jest.fn()} /></UiHost>);
        });
        expect(renderer2.root.findAllByProps({testID: 'form-dialog-submit'})).toHaveLength(0);
    });
});
