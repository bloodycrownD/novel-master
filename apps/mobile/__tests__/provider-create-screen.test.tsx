/**
 * ProviderCreateScreen（T-PI9）：草稿表单——点行弹输入框填值，底部「新建」在三项必填齐了才可点；
 * 创建成功用返回的 provider.id 导航、toast 用 displayName；失败 toast 带原因、不导航。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Button as PaperButton} from 'react-native-paper';
// 输入弹窗（ui/dialog）里的输入框是 RN TextInput，不再是 paper 的。
import {TextInput as DialogInput} from 'react-native';
import {Result} from '@novel-master/core/errors';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));
jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: jest.fn()})}));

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

jest.mock('@/shell/providers/ToastHost', () => ({
    useToast: () => ({showToast: mockShowToast}),
}));

import {ProviderCreateScreen} from '@/screens/stack/ProviderCreateScreen';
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

    it('没填完名称 / Base URL / API Key 时「新建」不可点，填齐后可点', async () => {
        let renderer!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            renderer = TestRenderer.create(<UiHost><ProviderCreateScreen /></UiHost>);
        });
        expect(treeText(renderer.root.findByProps({testID: 'provider-create-submit-primary'}))).toContain('创建');
        await fillRow(renderer, 'provider-form-name', '智谱');
        expect(submitButton(renderer).props.disabled).toBe(true);
        await fillRow(renderer, 'provider-form-base-url', 'https://api.example.com/v1');
        expect(submitButton(renderer).props.disabled).toBe(true);
        await fillRow(renderer, 'provider-form-api-key', 'secret-key');
        expect(submitButton(renderer).props.disabled).toBe(false);
    });

    it('创建成功后用返回的 provider.id 导航，toast 用 displayName', async () => {
        const renderer = await renderAndFill();
        await act(async () => {
            submitButton(renderer).props.onPress();
            await Promise.resolve();
            await Promise.resolve();
        });

        expect(mockCreate).toHaveBeenCalledWith(
            expect.objectContaining({
                displayName: '智谱',
                baseUrl: 'https://api.example.com/v1',
                apiKey: 'secret-key',
            }),
        );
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
