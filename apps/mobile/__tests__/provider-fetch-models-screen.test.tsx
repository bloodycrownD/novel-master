/**
 * ProviderFetchModelsScreen（远程拉取独立页，照旧 FetchModelsSheet 行为平移）：
 * - 打开即多选态：顶栏「已选 0 项 · 全选」、底部胶囊「添加」置灰（数量只在顶栏）；返回键直接离开页面
 * - 点卡勾选/取消；已添加卡不可勾
 * - 全选只作用于当前过滤结果内未添加的行
 * - 添加成功：逐个保存、卡片标「已添加」、勾选清空、不退出页面
 * - 部分失败：报错、已成功行标「已添加」、未保存行保留勾选
 * - 拉取失败显示原因 + 重试；空结果显示空态文案
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {TextInput} from 'react-native';
import {Result} from '@novel-master/core/common';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual('react-native-safe-area-context') as typeof import('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

const mockGoBack = jest.fn();
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({navigate: jest.fn(), goBack: mockGoBack}),
    useRoute: () => ({params: {providerId: 'p1'}}),
}));

const mockSetStackOverride = jest.fn();
jest.mock('@/components/context/HeaderContext', () => ({useStackOverrideSetter: () => mockSetStackOverride}));
jest.mock('@/lib/hooks/common/useBatchBackExit', () => ({useBatchBackExit: jest.fn()}));

const SUGGESTIONS = [
    {vendorModelId: 'gpt-4o', displayName: 'GPT-4o 对话'},
    {vendorModelId: 'claude-3-sonnet', displayName: 'Claude 3 Sonnet'},
    {vendorModelId: 'ernie-speed', displayName: null},
];
// 模型列表里已有的模型：页面打开就标「已添加」、不可勾、全选跳过。
const SAVED = [{id: 'm1', providerId: 'p1', vendorModelId: 'gpt-4o', modelName: 'gpt-4o', settings: {}}];

const mockFetch = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockSavedList = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockSave = jest.fn<(...args: unknown[]) => Promise<unknown>>();

// 屏幕已切 registry 取件（Container.get('providers')）：测试按槽给替身（spec §10.1），读未填槽即抛。
jest.mock('@/lib/container', () => ({Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)}}));
fakeServices('modelService', {fetchByProviderId: mockFetch, queryByParams: mockSavedList, insert: mockSave});

import {ProviderFetchModelsScreen} from '@/screens/providers/ProviderFetchModelsScreen';
import {fakeServices} from '../test-utils/fake-services';
import {coreT} from '@/lib/utils/i18n/core';
import {UiHost, treeText} from './helpers/ui-test-utils';

async function renderScreen() {
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(<UiHost><ProviderFetchModelsScreen /></UiHost>);
    });
    return renderer;
}

/** 多选态顶栏覆盖（最后一次 setStackOverride）：title / onBack / action(全选开关)。 */
function lastOverride() {
    return mockSetStackOverride.mock.calls.at(-1)![0] as {title: string; onBack: () => void; action: React.ReactElement<{onPress: () => void}>};
}

/** 底部胶囊「添加」操作项（文案恒为「添加」，不带数量）。 */
function addItem(renderer: TestRenderer.ReactTestRenderer) {
    return renderer.root.findAllByProps({testID: 'provider-fetch-models-add'})[0];
}

/** 顶栏「已选 N 项」：选中数量只在这里体现。 */
function expectSelectedCount(count: number) {
    expect(lastOverride().title).toBe(coreT({key: 'ui.common.selected_count', params: {count: String(count)}}));
}

function rowOf(renderer: TestRenderer.ReactTestRenderer, vendorModelId: string) {
    return renderer.root.findAllByProps({testID: `fetch-model-row-${vendorModelId}`})[0];
}

describe('ProviderFetchModelsScreen', () => {
    beforeEach(() => {
        mockGoBack.mockClear();
        mockSetStackOverride.mockClear();
        mockFetch.mockReset().mockResolvedValue({abort: jest.fn(), result: Promise.resolve({kind: 'completed', value: SUGGESTIONS})});
        mockSavedList.mockReset().mockResolvedValue(Result.ok(SAVED));
        mockSave.mockReset().mockResolvedValue(Result.ok(undefined));
    });

    it('打开即多选态：顶栏「已选 0 项 · 全选」、返回键直接离开页面、胶囊「添加」置灰', async () => {
        const renderer = await renderScreen();
        expect(treeText(renderer.root)).toContain('GPT-4o 对话');
        const override = lastOverride();
        expect(override.title).toBe(coreT({key: 'ui.common.selected_count', params: {count: '0'}}));
        expect(typeof override.onBack).toBe('function');
        await act(async () => {
            override.onBack();
        });
        expect(mockGoBack).toHaveBeenCalledTimes(1);
        expect(renderer.root.findAllByProps({testID: 'provider-fetch-models-capsule'}).length).toBeGreaterThan(0);
        expect(addItem(renderer).props.accessibilityLabel).toBe('添加');
        expect(addItem(renderer).props.accessibilityState).toEqual({disabled: true});
    });

    it('点卡勾选/取消，顶栏已选数与胶囊置灰跟着变；已添加卡不可勾', async () => {
        const renderer = await renderScreen();
        // 已添加的 gpt-4o：行尾「已添加」，点了不勾
        expect(treeText(renderer.root)).toContain('已添加');
        await act(async () => {
            rowOf(renderer, 'gpt-4o').props.onPress();
        });
        expectSelectedCount(0);
        // 点 claude 勾上 → 已选 1、添加可点；再点取消
        await act(async () => {
            rowOf(renderer, 'claude-3-sonnet').props.onPress();
        });
        expectSelectedCount(1);
        expect(addItem(renderer).props.accessibilityState).toEqual({disabled: false});
        await act(async () => {
            rowOf(renderer, 'claude-3-sonnet').props.onPress();
        });
        expectSelectedCount(0);
        expect(addItem(renderer).props.accessibilityState).toEqual({disabled: true});
    });

    it('全选只作用于当前过滤结果内未添加的行', async () => {
        const renderer = await renderScreen();
        // 全选：跳过已添加的 gpt-4o，勾 claude + ernie
        await act(async () => {
            lastOverride().action.props.onPress();
        });
        expectSelectedCount(2);
        // 过滤到 claude 后全选：只勾 claude 一行
        await act(async () => {
            renderer.root.findAllByType(TextInput)[0].props.onChangeText('claude');
        });
        await act(async () => {
            lastOverride().action.props.onPress();
        });
        expectSelectedCount(1);
        // 清空过滤：ernie 没被勾上（旧勾选已被重置语义清掉），仍是已选 1
        await act(async () => {
            renderer.root.findAllByType(TextInput)[0].props.onChangeText('');
        });
        expectSelectedCount(1);
    });

    it('添加成功：逐个保存、卡片标「已添加」、勾选清空、不退出页面', async () => {
        const renderer = await renderScreen();
        await act(async () => {
            rowOf(renderer, 'claude-3-sonnet').props.onPress();
        });
        await act(async () => {
            addItem(renderer).props.onPress();
        });
        expect(mockSave).toHaveBeenCalledTimes(1);
        expect(mockSave).toHaveBeenCalledWith({providerId: 'p1', vendorModelId: 'claude-3-sonnet', modelName: 'Claude 3 Sonnet'});
        expect(treeText(renderer.root)).toContain('已添加');
        expectSelectedCount(0);
        expect(mockGoBack).not.toHaveBeenCalled();
    });

    it('部分失败：报错、已成功行标「已添加」、未保存行保留勾选', async () => {
        mockSave.mockResolvedValueOnce(Result.ok(undefined)).mockResolvedValueOnce(Result.err(new Error('boom')));
        const renderer = await renderScreen();
        await act(async () => {
            lastOverride().action.props.onPress();
        });
        expectSelectedCount(2);
        await act(async () => {
            addItem(renderer).props.onPress();
        });
        // claude 成功、ernie 失败即停：第二次保存失败，ernie 没保存
        expect(mockSave).toHaveBeenCalledTimes(2);
        expect(treeText(renderer.root)).toContain('boom');
        expectSelectedCount(1);
        expect(addItem(renderer).props.accessibilityState).toEqual({disabled: false});
    });

    it('拉取失败显示原因 + 重试；重试成功后渲染列表', async () => {
        mockFetch.mockReset()
            .mockResolvedValueOnce({abort: jest.fn(), result: Promise.resolve({kind: 'failed', error: new Error('401')})})
            .mockResolvedValueOnce({abort: jest.fn(), result: Promise.resolve({kind: 'completed', value: SUGGESTIONS})});
        const renderer = await renderScreen();
        expect(treeText(renderer.root)).toContain('401');
        await act(async () => {
            renderer.root.findAllByProps({testID: 'provider-fetch-models-state-action'})[0].props.onPress();
        });
        expect(treeText(renderer.root)).toContain('GPT-4o 对话');
    });

    it('一条都没拉到：显示「未拉取到可用模型」空态', async () => {
        mockFetch.mockReset().mockResolvedValue({abort: jest.fn(), result: Promise.resolve({kind: 'completed', value: []})});
        const renderer = await renderScreen();
        expect(treeText(renderer.root)).toContain(coreT({key: 'ui.provider.no_models_fetched'}));
    });
});
