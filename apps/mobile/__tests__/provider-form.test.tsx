/**
 * ProviderForm：行集合的两种提交出口（草稿 onChange / 立即生效 commit）都只带被改的那一个字段，
 * 行内校验拒绝时不提交；toCreateInput / parseBodyParamsJson 的转换规则。
 */
import React from 'react';
import {describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Button as PaperButton} from 'react-native-paper';
// 输入弹窗（ui/dialog）里的输入框是 RN TextInput，不再是 paper 的。
import {TextInput as DialogInput} from 'react-native';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));
jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: jest.fn()})}));

import {EMPTY_PROVIDER_FORM, ProviderForm, ProviderFormMapper, type ProviderFormValues} from '@/components/provider/ProviderForm';
import {treeText, UiHost} from './helpers/ui-test-utils';

const baseValues: ProviderFormValues = {
    ...EMPTY_PROVIDER_FORM,
    displayName: '智谱',
    baseUrl: 'https://api.example.com/v1',
    apiKey: 'secret-key',
};

const editValues: ProviderFormValues = {...baseValues, protocol: 'anthropic'};

describe('providerForm helpers (T-PI9)', () => {
    it('providerFormToCreateInput 要求 displayName 且无用户 id', () => {
        const input = ProviderFormMapper.toCreateInput(baseValues);
        expect(input).toMatchObject({
            displayName: '智谱',
            baseUrl: 'https://api.example.com/v1',
            apiKey: 'secret-key',
        });
        expect('id' in input).toBe(false);
    });

    it('providerFormToCreateInput 拒绝空白名称（翻转原 omit displayName）', () => {
        expect(() =>
            ProviderFormMapper.toCreateInput({
                ...baseValues,
                displayName: '   ',
            }),
        ).toThrow(/服务商名称/);
    });
});

describe('providerForm 自定义参数（provider-body-params）', () => {
    it('create：非空自定义参数原样进入 bodyParams（值任意 JSON）', () => {
        const input = ProviderFormMapper.toCreateInput({
            ...baseValues,
            bodyParamsJson: '{"tool_stream": true, "top_k": 5, "nested": {"a": [1, null]}}',
        });
        expect(input.bodyParams).toEqual({tool_stream: true, top_k: 5, nested: {a: [1, null]}});
    });

    it('create：空文本自定义参数为显式空对象', () => {
        const input = ProviderFormMapper.toCreateInput(baseValues);
        expect(input.bodyParams).toEqual({});
    });

    it('create：数组根/非 JSON 抛中文错误', () => {
        expect(() => ProviderFormMapper.toCreateInput({...baseValues, bodyParamsJson: '[1,2]'})).toThrow(/自定义参数必须是 JSON 对象/);
        expect(() => ProviderFormMapper.toCreateInput({...baseValues, bodyParamsJson: 'not-json'})).toThrow();
    });

    it('parseBodyParamsJson：null 根抛中文错误，空文本返回 {}（保存即清空）', () => {
        expect(ProviderFormMapper.parseBodyParamsJson('')).toEqual({});
        expect(ProviderFormMapper.parseBodyParamsJson('  ')).toEqual({});
        expect(() => ProviderFormMapper.parseBodyParamsJson('null')).toThrow(/自定义参数必须是 JSON 对象/);
    });

    it('parseBodyParamsJson：非空自定义参数透传解析结果', () => {
        expect(ProviderFormMapper.parseBodyParamsJson('{"temperature": 0.9}')).toEqual({temperature: 0.9});
    });

    it('parseHeadersJson：空文本返回 undefined（不写入），非字符串值抛中文错误', () => {
        expect(ProviderFormMapper.parseHeadersJson('')).toBeUndefined();
        expect(ProviderFormMapper.parseHeadersJson('{"X-Custom":"value"}')).toEqual({'X-Custom': 'value'});
        expect(() => ProviderFormMapper.parseHeadersJson('{"X-Custom":1}')).toThrow();
    });
});

/** 点某一行弹出输入框，输入文本后点「确定」。 */
async function editRow(renderer: TestRenderer.ReactTestRenderer, rowTestID: string, text: string) {
    const row = renderer.root.findAll(node => node.props.testID === rowTestID && typeof node.props.onPress === 'function')[0];
    await act(async () => {
        row.props.onPress();
    });
    await act(async () => {
        renderer.root.findAllByType(DialogInput)[0].props.onChangeText(text);
    });
    await act(async () => {
        renderer.root.findAllByType(PaperButton).find(node => treeText(node) === '确定')?.props.onPress?.();
    });
}

describe('ProviderForm 行集合：单字段提交', () => {
    it('草稿模式：改名称只回调 {displayName}，其余字段不进 patch', async () => {
        const onChange = jest.fn();
        let renderer!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            renderer = TestRenderer.create(<UiHost><ProviderForm mode="create" values={baseValues} onChange={onChange} /></UiHost>);
        });
        await editRow(renderer, 'provider-form-name', '新名称');
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(onChange).toHaveBeenCalledWith({displayName: '新名称'});
    });

    it('立即生效模式：改 Base URL 只提交 {baseUrl}，带 validate 时空白被拒', async () => {
        const commit = jest.fn(async () => ({ok: true, value: undefined}));
        const validate = (field: string, value: string) => (value.trim() ? undefined : '必填');
        let renderer!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            renderer = TestRenderer.create(<UiHost><ProviderForm mode="edit" values={editValues} commit={commit} validate={validate} /></UiHost>);
        });
        await editRow(renderer, 'provider-form-base-url', '   ');
        expect(commit).not.toHaveBeenCalled();

        await editRow(renderer, 'provider-form-base-url', 'https://api.example.com/v2');
        expect(commit).toHaveBeenCalledTimes(1);
        expect(commit).toHaveBeenCalledWith({baseUrl: 'https://api.example.com/v2'});
    });

    it('立即生效模式：API Key 只提交 {apiKey}，行上只显示圆点', async () => {
        const commit = jest.fn(async () => ({ok: true, value: undefined}));
        let renderer!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            renderer = TestRenderer.create(<UiHost><ProviderForm mode="edit" values={editValues} commit={commit} /></UiHost>);
        });
        expect(treeText(renderer.root.findAll(node => node.props.testID === 'provider-form-api-key')[0])).toContain('••••••••');
        await editRow(renderer, 'provider-form-api-key', 'sk-new');
        expect(commit).toHaveBeenCalledTimes(1);
        expect(commit).toHaveBeenCalledWith({apiKey: 'sk-new'});
    });
});
