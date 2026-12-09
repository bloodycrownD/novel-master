/**
 * ProviderCreateScreen（T-PI9 + ui-tuning 改版）：草稿模式的 ProviderConfigForm（连接 / 认证两组，
 * 高级组不渲染）+ 底部「创建」——名称 / Base URL / API Key trim 后非空才可点；创建参数与旧
 * ProviderForm.toCreateInput 一致（四字段 trim、无 id / headers / bodyParams）；成功用返回的
 * provider.id 导航、toast 用 displayName；失败 toast 带原因、不导航。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Button as PaperButton} from 'react-native-paper';
// 输入弹窗（ui/dialog）里的输入框是 RN TextInput，不再是 paper 的。
import {TextInput as DialogInput} from 'react-native';
import {Result} from '@novel-master/core/common';
import {fakeServices} from '../test-utils/fake-services';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));
jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));

const mockReplace = jest.fn();
const mockShowToast = jest.fn();
const mockCreate = jest.fn();
const mockNavigation = {replace: mockReplace, goBack: jest.fn()};

const createdProvider = {
    id: '550e8400-e29b-41d4-a716-446655440000',
    displayName: '智谱',
    protocol: 'openai' as const,
    baseUrl: 'https://api.example.com/v1',
    headers: {},
    isBuiltin: false,
};

jest.mock('@react-navigation/native', () => ({
    useNavigation: () => mockNavigation,
}));

jest.mock('@/lib/service/services', () => ({
    Services: {get: () => ({providers: {providers: {create: mockCreate}}})},
}));

// 屏幕已切 registry 取件（Services.get('providers')）：测试按槽给替身（spec §10.1），读未填槽即抛；旧 services mock 并存（双 jest.mock）。
jest.mock('@/lib/service/registry', () => ({
    Services: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));
fakeServices('providers', {providers: {create: mockCreate}});

import {ProviderCreateScreen} from '@/screens/providers/ProviderCreateScreen';
import {treeText, UiHost} from './helpers/ui-test-utils';

/** 点某一行弹出输入框，输入文本后点「确定」。 */
async function fillRow(renderer: TestRenderer.ReactTestRenderer, rowTestID: string, text: string) {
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

function submitButton(renderer: TestRenderer.ReactTestRenderer) {
    return renderer.root.findAll(node => node.props.testID === 'provider-create-submit-primary' && typeof node.props.onPress === 'function')[0];
}

/** testID 会同时落在复合节点与宿主节点上，只数宿主。 */
function rowsWithTestID(renderer: TestRenderer.ReactTestRenderer, testID: string) {
    return renderer.root.findAll(node => typeof node.type === 'string' && node.props.testID === testID);
}

async function renderAndFill() {
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(<UiHost><ProviderCreateScreen /></UiHost>);
    });
    await fillRow(renderer, 'provider-form-name', '智谱');
    await fillRow(renderer, 'provider-form-base-url', 'https://api.example.com/v1');
    await fillRow(renderer, 'provider-form-api-key', 'secret-key');
    return renderer;
}

describe('ProviderCreateScreen (T-PI9)', () => {
    beforeEach(() => {
        mockReplace.mockClear();
        mockShowToast.mockClear();
        mockCreate.mockReset();
        mockCreate.mockResolvedValue(Result.ok(createdProvider));
    });

    it('新建页是草稿模式：只有连接 / 认证两组，请求头 / 自定义参数两行不可见', async () => {
        let renderer!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            renderer = TestRenderer.create(<UiHost><ProviderCreateScreen /></UiHost>);
        });
        expect(rowsWithTestID(renderer, 'provider-form-advanced')).toEqual([]);
        expect(rowsWithTestID(renderer, 'provider-form-headers')).toEqual([]);
        expect(rowsWithTestID(renderer, 'provider-form-body-params')).toEqual([]);
        // 连接 / 认证两组的四个字段行都在。
        expect(rowsWithTestID(renderer, 'provider-form-name').length).toBe(1);
        expect(rowsWithTestID(renderer, 'provider-form-protocol').length).toBe(1);
        expect(rowsWithTestID(renderer, 'provider-form-base-url').length).toBe(1);
        expect(rowsWithTestID(renderer, 'provider-form-api-key').length).toBe(1);
    });

    it('没填完名称 / Base URL / API Key 时「创建」不可点，纯空白也不算填过，填齐后可点', async () => {
        let renderer!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            renderer = TestRenderer.create(<UiHost><ProviderCreateScreen /></UiHost>);
        });
        expect(treeText(renderer.root.findByProps({testID: 'provider-create-submit-primary'}))).toContain('创建');
        await fillRow(renderer, 'provider-form-name', '智谱');
        expect(submitButton(renderer).props.disabled).toBe(true);
        await fillRow(renderer, 'provider-form-base-url', 'https://api.example.com/v1');
        expect(submitButton(renderer).props.disabled).toBe(true);
        await fillRow(renderer, 'provider-form-name', '   ');
        expect(submitButton(renderer).props.disabled).toBe(true);
        await fillRow(renderer, 'provider-form-name', '智谱');
        await fillRow(renderer, 'provider-form-api-key', 'secret-key');
        expect(submitButton(renderer).props.disabled).toBe(false);
    });

    it('创建参数与旧实现一致：四字段 trim、协议默认 openai，无 id / headers / bodyParams', async () => {
        const renderer = await renderAndFill();
        await act(async () => {
            submitButton(renderer).props.onPress();
            await Promise.resolve();
            await Promise.resolve();
        });

        expect(mockCreate).toHaveBeenCalledTimes(1);
        expect(mockCreate.mock.calls[0]?.[0]).toEqual({
            protocol: 'openai',
            baseUrl: 'https://api.example.com/v1',
            displayName: '智谱',
            apiKey: 'secret-key',
        });
    });

    it('创建成功后用返回的 provider.id 导航，toast 用 displayName', async () => {
        const renderer = await renderAndFill();
        await act(async () => {
            submitButton(renderer).props.onPress();
            await Promise.resolve();
            await Promise.resolve();
        });

        expect(mockCreate.mock.calls[0]?.[0]).not.toHaveProperty('id');
        expect(mockShowToast).toHaveBeenCalledWith('已创建服务商：智谱', {kind: 'success'});
        expect(mockReplace).toHaveBeenCalledWith('ProviderDetail', {
            providerId: createdProvider.id,
        });
    });

    it('创建失败时 toast 带原因，不导航', async () => {
        mockCreate.mockResolvedValue(Result.err(new Error('名称重复')));
        const renderer = await renderAndFill();
        await act(async () => {
            submitButton(renderer).props.onPress();
            await Promise.resolve();
            await Promise.resolve();
        });

        expect(mockReplace).not.toHaveBeenCalled();
        expect(String(mockShowToast.mock.calls[0]?.[0])).toContain('名称重复');
    });
});
