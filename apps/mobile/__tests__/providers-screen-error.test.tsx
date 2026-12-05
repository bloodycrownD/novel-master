/**
 * ProvidersScreen 列表加载错误态（cr-fix-spec b2/B-1）：
 * 加载失败渲染错误文案 + 重试，不再吞错伪装成空态；重试成功恢复列表。
 * 三种状态都落在 ListStateView（testID `providers-state`），列表行是 ListRow。
 *
 * 照 fetch-models-sheet.test.tsx 的 TestRenderer 直测风格；
 * 重型子组件与 navigation mock 掉，只驱动列表数据流。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Result} from '@novel-master/core/errors';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});

jest.mock('@react-navigation/native', () => {
    const mockReact = require('react');
    return {
        // 挂载时执行一次，对齐真实 focus 语义（每渲染都跑会触发 reload 无限循环）
        useFocusEffect: (cb: () => void | (() => void)) => {
            mockReact.useEffect(cb, []);
        },
        useNavigation: () => ({navigate: jest.fn()}),
    };
});

jest.mock('@/ui/sheet/BottomSheetMenu', () => ({
    BottomSheetMenu: () => null,
}));
jest.mock('@/lib/hooks/common/useDismissOverlaysOnBlur', () => ({
    useDismissOverlaysOnBlur: (_dismiss: () => void) => undefined,
}));

jest.mock('@/shell/providers/ToastHost', () => ({
    useToast: () => ({showToast: jest.fn()}),
}));

const mockList = jest.fn();
const mockSavedList = jest.fn();

const mockRuntime = {
    providers: {list: mockList},
    providerModels: {savedList: mockSavedList},
    state: {},
};

jest.mock('@/lib/service/services', () => ({
    Services: {get: () => ({providers: mockRuntime})},
}));

import {ProvidersScreen} from '@/screens/stack/ProvidersScreen';
import {treeText, UiHost} from './helpers/ui-test-utils';

/** 状态视图（ListStateView）节点；没有渲染出来时返回 undefined。 */
function stateOf(renderer: TestRenderer.ReactTestRenderer) {
    return renderer.root.findAll(node => typeof node.type === 'string' && node.props.testID === 'providers-state')[0];
}

async function renderScreen() {
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(<UiHost><ProvidersScreen /></UiHost>);
    });
    return {renderer};
}

const PROVIDERS = [{id: 'p1', displayName: 'OpenAI', apiKeyStatus: 'set'}];

describe('ProvidersScreen 列表加载错误态', () => {
    beforeEach(() => {
        mockList.mockReset().mockResolvedValue(Result.ok(PROVIDERS));
        mockSavedList.mockReset().mockResolvedValue(Result.ok([]));
    });

    it('B-1: 加载失败渲染错误文案与重试，空态文案不出现', async () => {
        mockList.mockRejectedValueOnce(new Error('服务商读取失败'));
        const {renderer} = await renderScreen();
        const state = stateOf(renderer);
        expect(state).toBeDefined();
        expect(treeText(state)).toContain('服务商读取失败');
        expect(treeText(state)).toContain('重试');
        expect(treeText(renderer.root)).not.toContain('暂无服务商');
    });

    it('B-1: 点重试成功后恢复列表', async () => {
        mockList.mockRejectedValueOnce(new Error('服务商读取失败')).mockResolvedValueOnce(Result.ok(PROVIDERS));
        const {renderer} = await renderScreen();
        expect(treeText(stateOf(renderer))).toContain('服务商读取失败');

        await act(async () => {
            renderer.root.findByProps({testID: 'providers-state-action'}).props.onPress();
        });
        expect(treeText(renderer.root.findByProps({testID: 'provider-row-p1'}))).toContain('OpenAI');
        expect(stateOf(renderer)).toBeUndefined();
    });

    it('B-1: 真无数据时仍显示空态', async () => {
        mockList.mockResolvedValueOnce(Result.ok([]));
        const {renderer} = await renderScreen();
        const text = treeText(stateOf(renderer));
        expect(text).toContain('暂无服务商');
        expect(text).not.toContain('重试');
    });

    it('就绪时顶部有「新建」与「管理」两个图标按钮，没有状态视图', async () => {
        const {renderer} = await renderScreen();
        expect(renderer.root.findAll(node => node.props.testID === 'line-icon-plus-square').length).toBeGreaterThan(0);
        expect(renderer.root.findByProps({testID: 'providers-manage'}).findAll(node => node.props.testID === 'line-icon-checklist-blank').length).toBeGreaterThan(0);
        expect(stateOf(renderer)).toBeUndefined();
    });
});
