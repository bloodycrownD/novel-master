/**
 * SearchEnginesScreen 列表屏迁到 ui/list-card 后的屏幕侧行为：
 *
 * - 首载失败显示重试，点重试重新 readConfig；
 * - 行开关写入失败：回滚到原值并 toast 带原因；
 * - 行菜单的「删除」只出现在自定义实例上；
 * - 「新建」是 headerAction 里的图标按钮，点击 navigate('SearchEngineDetail')。
 *
 * 行组件不 mock，断言走 testID 与树文本；照 search-engines-screen-reorder.test.tsx 的 TestRenderer 直测风格。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import type {SearchConfigPublic} from '@novel-master/core/model/search';
import {settingsTranslator} from '@/lib/utils/i18n/settings';
import {UiHost, treeText} from './helpers/ui-test-utils';

const TOKENS = {background: '#fff', bgSecondary: '#eee', surface: '#f8f8f8', surfaceElevated: '#fff', surfaceVariant: '#eee', text: '#111', textSecondary: '#666', textTertiary: '#999', border: '#ccc', borderLight: '#ddd', primary: '#007aff', primaryContainer: '#dcecff', danger: '#f00', success: '#0a0', alwaysWhite: '#fff', radiusFull: 999};
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));
jest.mock('react-native-safe-area-context', () => ({...(jest.requireActual('react-native-safe-area-context') as Record<string, unknown>), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

const mockShowToast = jest.fn();
jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));
// 顶栏覆盖：记下页面写出的覆盖内容供断言（blendWithPage / showMenu / action）。
const headerOverrides: Array<Record<string, unknown> | undefined> = [];
jest.mock('@/components/context/HeaderContext', () => ({
    useStackOverrideSetter: () => (override: Record<string, unknown> | undefined) => headerOverrides.push(override),
}));
jest.mock('@/lib/hooks/common/useDismissOverlaysOnBlur', () => ({useDismissOverlaysOnBlur: (_dismiss: () => void) => undefined}));

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => {
    const mockReact = require('react');
    return {
        useFocusEffect: (cb: () => void | (() => void)) => mockReact.useEffect(cb, [cb]),
        useIsFocused: () => true,
        useNavigation: () => ({navigate: mockNavigate, goBack: jest.fn()}),
    };
});

// 行菜单已统一到 PopoverMenu（真实组件渲染）：入口 `search-engine-menu-<id>`，卡片 `search-engine-menu-content-<id>`。

const mockReadConfig = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockSetEnabled = jest.fn<(...args: unknown[]) => Promise<void>>();
const mockSearchStore = {
    readConfig: (...args: unknown[]) => mockReadConfig(...args),
    setEnabled: (...args: unknown[]) => mockSetEnabled(...args),
    setEngineOrder: jest.fn(),
    deleteCustomEngine: jest.fn(),
};

// 屏幕已切 registry 取件（Services.get('search')）：jest.mock registry + fake-services 槽（spec §10.1），读未填槽即抛。
jest.mock('@/lib/service/registry', () => ({Services: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)}}));

import {SearchEnginesScreen} from '@/screens/search/SearchEnginesScreen';
import {fakeServices, resetFakeServices} from '../test-utils/fake-services';

const CUSTOM_ID = 'custom:abc12345';

function makeConfig(): SearchConfigPublic {
    return {
        engines: [
            {id: 'bocha', name: '博查搜索', enabled: true, needsKey: true, hasKey: true, needsBaseUrl: false, isCustom: false, paramHint: '博查参数'},
            {id: CUSTOM_ID, name: '我的搜索', enabled: false, needsKey: true, hasKey: false, needsBaseUrl: false, isCustom: true, paramHint: '自定义参数'},
        ],
        customEngines: [],
        presetOverrides: {},
        canRun: ['bocha'],
    };
}

/** 最外层带该 testID 且挂了 onPress 的节点。 */
function tappable(root: TestRenderer.ReactTestInstance, testID: string): TestRenderer.ReactTestInstance {
    const nodes = root.findAll(n => n.props && n.props.testID === testID && typeof n.props.onPress === 'function');
    expect(nodes.length).toBeGreaterThanOrEqual(1);
    return nodes[0];
}

const has = (root: TestRenderer.ReactTestInstance, testID: string) => root.findAll(n => n.props && n.props.testID === testID).length > 0;
const t = (key: Extract<Parameters<typeof settingsTranslator>[0], {readonly key: string}>['key']) => settingsTranslator({key});

async function render() {
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(
            <UiHost>
                <SearchEnginesScreen />
            </UiHost>,
        );
        for (let i = 0; i < 10; i++) {
            await Promise.resolve();
        }
    });
    return renderer;
}

async function flush() {
    await act(async () => {
        for (let i = 0; i < 10; i++) {
            await Promise.resolve();
        }
    });
}

async function press(root: TestRenderer.ReactTestInstance, testID: string) {
    await act(async () => {
        tappable(root, testID).props.onPress();
    });
    await flush();
}

/** 行开关节点（带无障碍状态的合成层）。 */
function switchOf(root: TestRenderer.ReactTestInstance, engineId: string): TestRenderer.ReactTestInstance {
    return root.find(n => n.props.testID === `search-engine-switch-${engineId}` && n.props.accessibilityState != null);
}

beforeEach(() => {
    jest.clearAllMocks();
    headerOverrides.length = 0;
    resetFakeServices();
    fakeServices('search', mockSearchStore);
    mockReadConfig.mockImplementation(async () => ({ok: true, value: makeConfig()}));
    mockSetEnabled.mockResolvedValue(undefined);
});

describe('SearchEnginesScreen 列表屏', () => {
    it('首载失败显示重试，点重试重新 readConfig', async () => {
        mockReadConfig.mockRejectedValueOnce(new Error('盘炸了'));
        const renderer = await render();
        const readsBefore = mockReadConfig.mock.calls.length;
        expect(has(renderer.root, 'search-engines-state')).toBe(true);
        expect(treeText(renderer.root)).toContain('盘炸了');
        expect(treeText(renderer.root)).toContain(t('settings.search.list.retry.mobile'));

        await press(renderer.root, 'search-engines-state-action');

        expect(mockReadConfig.mock.calls.length).toBeGreaterThan(readsBefore);
        expect(has(renderer.root, 'search-engines-state')).toBe(false);
        expect(treeText(renderer.root)).toContain('博查搜索');
    });

    it('开关写入失败：回滚到原值并 toast 带原因', async () => {
        mockSetEnabled.mockRejectedValueOnce(new Error('盘炸了'));
        const renderer = await render();
        expect(switchOf(renderer.root, CUSTOM_ID).props.accessibilityState.checked).toBe(false);

        await act(async () => {
            switchOf(renderer.root, CUSTOM_ID).props.onPress();
        });
        await flush();

        expect(mockSetEnabled).toHaveBeenCalledWith(CUSTOM_ID, true);
        expect(switchOf(renderer.root, CUSTOM_ID).props.accessibilityState.checked).toBe(false);
        expect(mockShowToast).toHaveBeenCalledWith(`${t('settings.search.toast.toggle_failed.mobile')}：盘炸了`, {kind: 'error'});
    });

    it('开关写入成功：保持新值，不 toast', async () => {
        const renderer = await render();
        await act(async () => {
            switchOf(renderer.root, CUSTOM_ID).props.onPress();
        });
        await flush();
        expect(switchOf(renderer.root, CUSTOM_ID).props.accessibilityState.checked).toBe(true);
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('行尾只有开关、没有「更多」菜单；长按进入多选，行尾换成勾选框', async () => {
        const renderer = await render();
        expect(renderer.root.findAll(node => typeof node.props.testID === 'string' && node.props.testID.startsWith('search-engine-menu-'))).toHaveLength(0);
        expect(has(renderer.root, `search-engine-switch-${CUSTOM_ID}`)).toBe(true);
        await act(async () => {
            tappable(renderer.root, `search-engine-row-${CUSTOM_ID}`).props.onLongPress();
            for (let i = 0; i < 10; i++) {
                await Promise.resolve();
            }
        });
        expect(has(renderer.root, `search-engine-check-${CUSTOM_ID}`)).toBe(true);
        expect(has(renderer.root, `search-engine-switch-${CUSTOM_ID}`)).toBe(false);
    });

    it('「新建」在顶栏动作位：顶栏与页面同底色、与「?」帮助按钮并存，点击 navigate(\'SearchEngineDetail\')；headerAction 行不再渲染', async () => {
        const renderer = await render();
        expect(has(renderer.root, 'search-engines-header-action')).toBe(false);
        const override = headerOverrides.at(-1)!;
        expect(override.blendWithPage).toBe(true);
        expect(override.showMenu).toBe(true);
        expect(override.action).toMatchObject({props: {testID: 'search-engines-create'}});
        await act(async () => {
            (override.action as React.ReactElement<{onPress: () => void}>).props.onPress();
            for (let i = 0; i < 10; i++) {
                await Promise.resolve();
            }
        });
        expect(mockNavigate).toHaveBeenCalledWith('SearchEngineDetail');
    });

    it('每行是单线图标行：图标 globe、按引擎名取色，行尾没有箭头', async () => {
        const renderer = await render();
        const row = tappable(renderer.root, `search-engine-row-${CUSTOM_ID}`);
        expect(row.props.line).toBe('globe');
        expect(row.props.tintByName).toBe('我的搜索');
        expect(row.props.trailing).toBeDefined();
        expect(renderer.root.findAll(n => (n.type as string) === 'Text' && n.children[0] === 'globe').length).toBe(0);
    });
});
