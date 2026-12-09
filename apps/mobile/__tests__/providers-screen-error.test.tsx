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
import {Result} from '@novel-master/core/common';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});
const mockNav = {navigate: jest.fn()};

jest.mock('@react-navigation/native', () => {
    const mockReact = require('react');
    return {
        // 挂载时执行一次，对齐真实 focus 语义（每渲染都跑会触发 reload 无限循环）
        useFocusEffect: (cb: () => void | (() => void)) => {
            mockReact.useEffect(cb, []);
        },
        useNavigation: () => mockNav,
    };
});

jest.mock('@/lib/hooks/common/useDismissOverlaysOnBlur', () => ({
    useDismissOverlaysOnBlur: (_dismiss: () => void) => undefined,
}));
// 顶栏覆盖：这里不包 HeaderProvider，记下页面写出的覆盖内容供断言。
const headerOverrides: Array<Record<string, unknown> | undefined> = [];
jest.mock('@/components/context/HeaderContext', () => ({
    useStackOverrideSetter: () => (override: Record<string, unknown> | undefined) => headerOverrides.push(override),
}));
jest.mock('@/lib/hooks/common/useBatchBackExit', () => ({
    useBatchBackExit: jest.fn(),
}));

jest.mock('@/ui/toast/toast-context', () => ({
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

// 屏幕已切 registry 取件（Services.get('providers')）：测试按槽给替身（spec §10.1），读未填槽即抛；旧 services mock 并存（双 jest.mock）。
jest.mock('@/lib/service/registry', () => ({
    Services: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));
fakeServices('providers', mockRuntime);

import {ProvidersScreen} from '@/screens/providers/ProvidersScreen';
import {fakeServices} from '../test-utils/fake-services';
import {coreT} from '@/lib/utils/i18n/core';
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

    it('就绪时没有「管理」按钮；顶栏与页面同底色，「新建」在顶栏动作位上、与标题同一行；没有状态视图', async () => {
        const {renderer} = await renderScreen();
        expect(renderer.root.findAll(node => node.props.testID === 'providers-manage')).toHaveLength(0);
        expect(renderer.root.findAll(node => node.props.testID === 'providers-header-action')).toHaveLength(0);
        const last = headerOverrides.at(-1);
        expect(last?.blendWithPage).toBe(true);
        expect(last?.action).toMatchObject({props: {testID: 'providers-add'}});
        expect(stateOf(renderer)).toBeUndefined();
    });

    it('长按一行进入多选并勾上它：顶栏标题换成已选计数、返回键退出、动作位换全选开关、行首变勾选框、底部胶囊出删除', async () => {
        const {renderer} = await renderScreen();
        // 普通态：顶栏动作位是「新建」，标题不带计数。
        expect(headerOverrides.at(-1)?.action).toMatchObject({props: {testID: 'providers-add'}});
        expect(headerOverrides.at(-1)?.title).toBeUndefined();
        await act(async () => {
            renderer.root.findByProps({testID: 'provider-row-p1'}).props.onLongPress();
        });
        // 多选态：顶栏标题换成「已选 1 项」、返回键退出多选、动作位是全选开关（「新建」让位）。
        expect(headerOverrides.at(-1)?.title).toBe(coreT({key: 'ui.common.selected_count', params: {count: '1'}}));
        expect(typeof headerOverrides.at(-1)?.onBack).toBe('function');
        expect(headerOverrides.at(-1)?.action).toMatchObject({props: {testID: 'providers-batch-select-all'}});
        // 底部胶囊的删除项可点（已勾上 1 行）。
        const deleteItem = renderer.root.findAll(node => node.props.testID === 'providers-batch-delete' && typeof node.props.onPress === 'function')[0];
        expect(deleteItem.props.accessibilityLabel).toBe(coreT({key: 'ui.common.delete'}));
        expect(deleteItem.props.accessibilityState).toEqual({disabled: false});
        // testID 落在勾选框组件与其下的宿主节点上，取带勾选状态的那个。
        expect(renderer.root.findAll(node => node.props.testID === 'provider-row-p1-check' && node.props.status != null)[0].props.status).toBe('checked');
        // 多选态长按不再响应：这一行仍勾着（长按后点行才是取消勾选）。
        await act(async () => {
            renderer.root.findByProps({testID: 'provider-row-p1'}).props.onLongPress();
        });
        expect(headerOverrides.at(-1)?.title).toBe(coreT({key: 'ui.common.selected_count', params: {count: '1'}}));
        expect(headerOverrides.at(-1)?.action).toMatchObject({props: {testID: 'providers-batch-select-all'}});
    });

    it('普通态点行进详情；多选态点行只切换勾选，不进详情；没选中时胶囊置灰', async () => {
        const nav = jest.requireMock('@react-navigation/native').useNavigation();
        const {renderer} = await renderScreen();
        await act(async () => {
            renderer.root.findByProps({testID: 'provider-row-p1'}).props.onPress();
        });
        expect(nav.navigate).toHaveBeenCalledWith('ProviderDetail', {providerId: 'p1'});
        await act(async () => {
            renderer.root.findByProps({testID: 'provider-row-p1'}).props.onLongPress();
        });
        await act(async () => {
            renderer.root.findByProps({testID: 'provider-row-p1'}).props.onPress();
        });
        expect(nav.navigate).toHaveBeenCalledTimes(1);
        expect(headerOverrides.at(-1)?.title).toBe(coreT({key: 'ui.common.selected_count', params: {count: '0'}}));
        expect(headerOverrides.at(-1)?.action).toMatchObject({props: {testID: 'providers-batch-select-all'}});
        // 勾选集空了：删除项置灰（卸掉 onPress，禁用态不能靠调用方自觉）。
        const deleteItem = renderer.root.findAll(node => node.props.testID === 'providers-batch-delete')[0];
        expect(deleteItem.props.accessibilityState).toEqual({disabled: true});
        expect(deleteItem.props.onPress).toBeUndefined();
    });
});
