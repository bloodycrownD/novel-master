/**
 * SearchEnginesScreen 列表屏（web-search-curl T-U3/T-U4）：行清单完全来自
 * `readConfig().engines`（core 动态全集：预置 + 自定义实例 + DDG，顺序即
 * engineOrderV2），本套件锁动态 fixture 下的：
 *
 * - 顺序渲染与状态标签（开关 / 密钥 / 实例地址三类提示，DDG 走「内置」徽标）；
 * - 行内开关 setEnabled（id 原样透传，与排序解耦）；
 * - 行菜单上移 / 下移：交换相邻位后整单 setEngineOrder 写库并重读，动态 id
 *   （含 `custom:` 实例）不丢；
 * - 保留项：行点击导航（仅预置 / 自定义实例；DDG 无详情页不导航）、标题栏
 *   「?」帮助弹窗、排序写库失败 toast。
 *
 * 照 providers-screen-error.test.tsx 的 TestRenderer 直测风格：行组件不 mock
 * （按 testID 定位行 / 开关 / 行尾菜单按钮），行菜单走真实 PopoverMenu（
 * openPopoverMenu 驱动），树文本与调用参数断言；store 经
 * 服务注册表的 search 成员取装配实例，mock 同一入口。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import type {SearchConfigPublic} from '@novel-master/core';
import {settingsTranslator} from '@/i18n/settings';
import './helpers/ui-test-utils';

jest.mock('react-native-safe-area-context', () => ({...jest.requireActual('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            background: '#fff',
            surface: '#f8f8f8',
            text: '#111',
            textSecondary: '#666',
            textTertiary: '#999',
            border: '#ccc',
            borderLight: '#ddd',
            primary: '#007aff',
            danger: '#f00',
            success: '#0a0',
        },
    }),
}))

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            background: '#fff',
            surface: '#f8f8f8',
            text: '#111',
            textSecondary: '#666',
            textTertiary: '#999',
            border: '#ccc',
            borderLight: '#ddd',
            primary: '#007aff',
            danger: '#f00',
            success: '#0a0',
        },
    }),
}));

const mockNavigate = jest.fn();

jest.mock('@react-navigation/native', () => {
    const mockReact = require('react');
    return {
        // 依赖数组跟随回调身份：标题 / fetcher 变化时重跑，对齐 focus 语义
        // （忽略依赖会拿初始闭包，标题永远停在加载态文案）。
        useFocusEffect: (cb: () => void | (() => void)) => {
            mockReact.useEffect(cb, [cb]);
        },
        useNavigation: () => ({navigate: mockNavigate}),
    };
});

// 状态标签：输出状态文本，断言 hasKey / baseUrl 翻转。
jest.mock('@/lib/components/provider/ApiKeyStatusTag', () => {
    const mockReact = require('react');
    const {Text} = require('react-native');
    return {
        ApiKeyStatusTag: (props: {status: 'set' | 'not set'}) => mockReact.createElement(Text, {tag: props.status}, `tag:${props.status}`),
    };
});

// 行尾没有「更多」菜单：长按进入多选，排序（上移 / 下移）与删除在底部胶囊，按 testID 定位操作项。卡片 `search-engine-menu-content-<id>`。

jest.mock('@/lib/hooks/common/useDismissOverlaysOnBlur', () => ({
    useDismissOverlaysOnBlur: (_dismiss: () => void) => undefined,
}));

const mockShowToast = jest.fn();

jest.mock('@/ui/toast/toast-context', () => ({
    useToast: () => ({showToast: mockShowToast}),
}));

const mockSetStackOverride = jest.fn();
const mockConfirm = jest.fn();

// 确认弹窗（删除自定义实例走命令式入口）与返回键退出多选：只记录调用。
jest.mock('@/lib/app-confirm', () => ({AppConfirm: {confirm: (...args: unknown[]) => mockConfirm(...args)}}));
jest.mock('@/lib/hooks/common/useBatchBackExit', () => ({useBatchBackExit: jest.fn()}));

// 顶栏 override：记录调用参数，供标题栏「?」帮助按钮断言。
jest.mock('@/lib/hooks/common/HeaderContext', () => ({
    useStackOverrideSetter: () => mockSetStackOverride,
}));

// 帮助 / 删除确认弹窗骨架：visible 时输出标记节点，供断言开关状态。
jest.mock('@/ui/dialog/ModalShell', () => {
    const mockReact = require('react');
    const {Text} = require('react-native');
    return {
        ModalShell: (props: {visible: boolean; children?: React.ReactNode}) => (props.visible ? mockReact.createElement(Text, {testModalShell: 'open'}, props.children ?? null) : null),
    };
});

// searchConfig store（core createSearchConfigStore 形状）：本套件只替换注册表上的该实例。
const mockReadConfig = jest.fn();
const mockSetEnabled = jest.fn();
const mockSetEngineOrder = jest.fn();
const mockDeleteCustomEngine = jest.fn();

const mockSearchStore = {
        readConfig: (...args: unknown[]) => mockReadConfig(...args),
        setEnabled: (...args: unknown[]) => mockSetEnabled(...args),
        setEngineOrder: (...args: unknown[]) => mockSetEngineOrder(...args),
    deleteCustomEngine: (...args: unknown[]) => mockDeleteCustomEngine(...args),
};

jest.mock('@/lib/service/services', () => ({
    Services: {get: () => ({search: mockSearchStore})},
}));

import {SearchEnginesScreen} from '@/lib/screens/search/SearchEnginesScreen';

const CUSTOM_ID = 'custom:abc12345';

/** 动态读模型 fixture：预置 + 自定义 + DDG 混排，覆盖三类状态提示。 */
function makeConfig(): SearchConfigPublic {
    return {
        engines: [
            {
                id: 'bocha',
                name: '博查搜索',
                enabled: true,
                needsKey: true,
                hasKey: true,
                needsBaseUrl: false,
                isCustom: false,
                paramHint: '博查参数',
            },
            {
                id: CUSTOM_ID,
                name: '我的搜索',
                enabled: false,
                needsKey: true,
                hasKey: false,
                needsBaseUrl: false,
                isCustom: true,
                paramHint: '自定义参数',
            },
            {
                id: 'duckduckgo',
                name: 'DuckDuckGo',
                enabled: true,
                needsKey: false,
                hasKey: false,
                needsBaseUrl: false,
                isCustom: false,
                paramHint: '',
            },
            {
                id: 'searxng',
                name: 'SearXNG',
                enabled: false,
                needsKey: false,
                hasKey: false,
                needsBaseUrl: true,
                isCustom: false,
                paramHint: '',
            },
            {
                id: 'deepseek',
                name: 'DeepSeek',
                enabled: true,
                needsKey: true,
                hasKey: false,
                needsBaseUrl: false,
                isCustom: false,
                paramHint: 'deepseek 参数',
            },
        ],
        customEngines: [
            {
                id: CUSTOM_ID,
                name: '我的搜索',
                createdAt: '2026-11-01T00:00:00.000Z',
                template: {
                    name: '我的搜索',
                    method: 'POST',
                    url: 'https://api.example.com/search',
                    headers: {Authorization: 'Bearer {{apiKey}}'},
                    defaultBody: '{"query":"{{query}}"}',
                    paramHint: '自定义参数',
                },
            },
        ],
        presetOverrides: {},
        canRun: ['bocha', 'duckduckgo'],
    };
}

/** 递归收集渲染树里全部展示文本（避开 toJSON 的循环引用）。 */
function treeText(node: TestRenderer.ReactTestInstance | string | number): string {
    if (node == null) {
        return '';
    }
    if (typeof node === 'string' || typeof node === 'number') {
        return String(node);
    }
    let out = '';
    for (const child of node.children) {
        out += treeText(child);
    }
    return out;
}

/** 行节点：ListRow 的根 Pressable（合成层与宿主层各一份，只取带 title 的合成层），testID 按引擎 id。 */
function rowsOf(root: TestRenderer.ReactTestInstance): TestRenderer.ReactTestInstance[] {
    return root.findAll(node => typeof node.props.testID === 'string' && node.props.testID.startsWith('search-engine-row-') && typeof node.props.onPress === 'function' && typeof node.props.title === 'string');
}

function rowById(root: TestRenderer.ReactTestInstance, engineId: string): TestRenderer.ReactTestInstance {
    const row = rowsOf(root).find(node => node.props.testID === `search-engine-row-${engineId}`);
    expect(row).toBeDefined();
    return row!;
}

/** 行标题序列（按树内顺序）。 */
function rowTitles(root: TestRenderer.ReactTestInstance): string[] {
    return rowsOf(root).map(node => node.props.title as string);
}

const t = (key: Parameters<typeof settingsTranslator>[0]['key']) => settingsTranslator({key});

/** 长按一行进入多选并勾上它。 */
async function enterBatch(root: TestRenderer.ReactTestInstance, engineId: string): Promise<void> {
    await act(async () => {
        rowById(root, engineId).props.onLongPress();
        for (let i = 0; i < 10; i++) {
            await Promise.resolve();
        }
    });
}

/** 底部胶囊里某个操作项（上移 / 下移 / 删除），带按压回调的那个节点。 */
function capsuleItem(root: TestRenderer.ReactTestInstance, key: 'move-up' | 'move-down' | 'delete'): TestRenderer.ReactTestInstance {
    // 置灰的操作项可能没有带 onPress 的节点：按 testID 取最外层那个，禁用态从它身上读。
    const item = root.findAll(node => node.props.testID === `search-engines-batch-${key}`)[0];
    expect(item).toBeDefined();
    return item;
}

/** 按下胶囊里的某个操作项（取带按压回调的那个节点）。 */
async function pressCapsuleItem(root: TestRenderer.ReactTestInstance, key: 'move-up' | 'move-down' | 'delete'): Promise<void> {
    const item = root.findAll(node => node.props.testID === `search-engines-batch-${key}` && typeof node.props.onPress === 'function')[0];
    expect(item).toBeDefined();
    await act(async () => {
        item.props.onPress();
        for (let i = 0; i < 10; i++) {
            await Promise.resolve();
        }
    });
}

async function renderScreen() {
    let renderer: TestRenderer.ReactTestRenderer | undefined;
    await act(async () => {
        renderer = TestRenderer.create(<SearchEnginesScreen />);
        for (let i = 0; i < 10; i++) {
            await Promise.resolve();
        }
    });
    return {renderer: renderer!};
}

describe('SearchEnginesScreen 列表屏（web-search-curl 动态清单）', () => {
    beforeEach(() => {
        mockShowToast.mockReset();
        mockNavigate.mockReset();
        mockSetStackOverride.mockReset();
        mockReadConfig.mockReset().mockImplementation(async () => ({
            ok: true,
            value: makeConfig(),
        }));
        mockSetEnabled.mockReset().mockResolvedValue(undefined);
        mockSetEngineOrder.mockReset().mockResolvedValue(undefined);
        mockDeleteCustomEngine.mockReset().mockResolvedValue(undefined);
        mockConfirm.mockReset().mockResolvedValue('cancel');
    });

    it('按 readConfig().engines 顺序动态渲染预置 / 自定义 / DDG 行', async () => {
        const {renderer} = await renderScreen();
        // FIX-23：预置行标题读模型 name 优先（静态表仅未知 id 兜底）。
        expect(rowTitles(renderer.root)).toEqual(['博查搜索', '我的搜索', 'DuckDuckGo', 'SearXNG', 'DeepSeek']);
        // 顺序跟随 fixture，不按静态出厂表重排。
        const text = treeText(renderer.root);
        expect(text.indexOf('博查搜索')).toBeLessThan(text.indexOf('我的搜索'));
        expect(text.indexOf('我的搜索')).toBeLessThan(text.indexOf('DuckDuckGo'));
        expect(text.indexOf('DuckDuckGo')).toBeLessThan(text.indexOf('SearXNG'));
    });

    it('状态标签：hasKey / 实例地址 / 开关三类状态按引擎实时状态渲染（开关态不进文案）', async () => {
        const {renderer} = await renderScreen();

        // 预置且已存 key：set 标签，无缺失提示；开关态由开关本身表达，文案不重复。
        const bocha = treeText(rowById(renderer.root, 'bocha'));
        expect(bocha).toContain('tag:set');
        expect(bocha).not.toContain('未配置密钥');
        expect(bocha).not.toContain('已关闭');

        // 自定义实例关闭且无 key：not set + 未配置密钥（「已关闭」不再进副标题）。
        const custom = treeText(rowById(renderer.root, CUSTOM_ID));
        expect(custom).toContain('tag:not set');
        expect(custom).toContain('自定义模板');
        expect(custom).not.toContain('已关闭');
        expect(custom).toContain('未配置密钥');

        // searxng 需实例地址且未配置：not set + 未配置实例地址。
        const searxng = treeText(rowById(renderer.root, 'searxng'));
        expect(searxng).toContain('tag:not set');
        expect(searxng).toContain('未配置实例地址');

        // 预置需 key 未配置 + 开关开启：只有「未配置密钥」，无「已关闭」。
        const deepseek = treeText(rowById(renderer.root, 'deepseek'));
        expect(deepseek).toContain('tag:not set');
        expect(deepseek).toContain('未配置密钥');
        expect(deepseek).not.toContain('已关闭');

        // DDG 无凭据可配：走「内置」徽标，不是 set/not set 标签。
        const ddg = treeText(rowById(renderer.root, 'duckduckgo'));
        expect(ddg).toContain('内置');
        expect(ddg).not.toContain('tag:');
    });

    it('行内开关：setEnabled 收到动态 id，乐观翻转不等重读', async () => {
        const {renderer} = await renderScreen();
        expect(renderer.root.findAll(node => typeof node.props.testID === 'string' && node.props.testID.startsWith('search-engine-switch-')).map(node => node.props.testID).filter((id, index, all) => all.indexOf(id) === index)).toHaveLength(5);
        const switches = renderer.root.findAll(node => node.props.testID === 'search-engine-switch-custom:abc12345' && node.props.accessibilityState != null);
        expect(switches.length).toBeGreaterThanOrEqual(1);

        await act(async () => {
            switches[0].props.onPress();
            for (let i = 0; i < 10; i++) {
                await Promise.resolve();
            }
        });

        expect(mockSetEnabled).toHaveBeenCalledTimes(1);
        expect(mockSetEnabled).toHaveBeenCalledWith(CUSTOM_ID, true);
        expect(renderer.root.find(node => node.props.testID === 'search-engine-switch-custom:abc12345' && node.props.accessibilityState != null).props.accessibilityState.checked).toBe(true);
    });

    it('多选上移：选中的行各往上挪一位，按动态 id 整单写库并重读', async () => {
        const {renderer} = await renderScreen();
        const readsBefore = mockReadConfig.mock.calls.length;
        // 行尾不再有「更多」菜单：长按进入多选，排序在底部胶囊。
        expect(renderer.root.findAll(node => typeof node.props.testID === 'string' && node.props.testID.startsWith('search-engine-menu-'))).toHaveLength(0);

        await enterBatch(renderer.root, CUSTOM_ID);
        await pressCapsuleItem(renderer.root, 'move-up');

        expect(mockSetEngineOrder).toHaveBeenCalledTimes(1);
        expect(mockSetEngineOrder).toHaveBeenCalledWith([CUSTOM_ID, 'bocha', 'duckduckgo', 'searxng', 'deepseek']);
        // 上移后重读刷新（初始挂载一次 + 排序后一次）。
        expect(mockReadConfig.mock.calls.length).toBe(readsBefore + 1);
    });

    it('多选下移：首位上移禁用、末位下移禁用；中间行下移后顺序含自定义 id', async () => {
        let renderer!: TestRenderer.ReactTestRenderer;
        // 首位 bocha：上移禁用、下移可用。
        ({renderer} = await renderScreen());
        await enterBatch(renderer.root, 'bocha');
        expect(capsuleItem(renderer.root, 'move-up').props.accessibilityState.disabled).toBe(true);
        expect(capsuleItem(renderer.root, 'move-down').props.accessibilityState.disabled).toBe(false);

        // 末位 deepseek：下移禁用。
        ({renderer} = await renderScreen());
        await enterBatch(renderer.root, 'deepseek');
        expect(capsuleItem(renderer.root, 'move-down').props.accessibilityState.disabled).toBe(true);
        expect(capsuleItem(renderer.root, 'move-up').props.accessibilityState.disabled).toBe(false);

        // 自定义实例（下标 1）下移 → 与 DDG 交换。
        ({renderer} = await renderScreen());
        await enterBatch(renderer.root, CUSTOM_ID);
        await pressCapsuleItem(renderer.root, 'move-down');
        expect(mockSetEngineOrder).toHaveBeenCalledWith(['bocha', 'duckduckgo', CUSTOM_ID, 'searxng', 'deepseek']);
    });

    it('多选删除：选中项里有内置引擎时「删除」置灰；只选自定义实例时可点，确认后逐个删并退出多选', async () => {
        let renderer!: TestRenderer.ReactTestRenderer;
        mockConfirm.mockResolvedValue('confirm');
        ({renderer} = await renderScreen());
        await enterBatch(renderer.root, 'bocha');
        expect(capsuleItem(renderer.root, 'delete').props.accessibilityState.disabled).toBe(true);

        ({renderer} = await renderScreen());
        await enterBatch(renderer.root, CUSTOM_ID);
        expect(capsuleItem(renderer.root, 'delete').props.accessibilityState.disabled).toBe(false);
        await pressCapsuleItem(renderer.root, 'delete');
        expect(mockConfirm).toHaveBeenCalledWith({
            title: '删除自定义引擎',
            message: settingsTranslator({key: 'settings.search.detail.delete_notice.mobile', params: {name: '我的搜索'}}),
            cancel: {label: t('settings.search.list.cancel.mobile')},
            confirm: {label: t('settings.search.list.menu.delete'), danger: true},
        });
        expect(mockDeleteCustomEngine).toHaveBeenCalledWith(CUSTOM_ID);
        // 删完退出多选：行尾回到开关。
        expect(renderer.root.findAll(node => node.props.testID === `search-engine-switch-${CUSTOM_ID}` && node.props.accessibilityState != null).length).toBeGreaterThan(0);
    });

    it('点击行 navigate 详情页（DDG 兜底无详情页：点击无反应；自定义实例携带动态 id）', async () => {
        const {renderer} = await renderScreen();

        // DDG 是内置兜底（无模板 / 无凭据 / 参数说明出厂固定），点击不导航。
        await act(async () => {
            rowById(renderer.root, 'duckduckgo').props.onPress();
        });
        expect(mockNavigate).not.toHaveBeenCalled();

        await act(async () => {
            rowById(renderer.root, CUSTOM_ID).props.onPress();
        });
        expect(mockNavigate).toHaveBeenLastCalledWith('SearchEngineDetail', {
            engineId: CUSTOM_ID,
        });
    });

    it('标题栏「?」帮助按钮：override 菜单打开使用说明弹窗', async () => {
        const {renderer} = await renderScreen();
        expect(mockSetStackOverride).toHaveBeenCalled();
        const override = mockSetStackOverride.mock.calls.at(-1)![0];
        expect(override.title).toBe('搜索配置');
        expect(override.showMenu).toBe(true);
        // 初始弹窗关闭；点「?」后树里出现使用说明文本。
        expect(treeText(renderer.root)).not.toContain('使用说明');
        await act(async () => {
            override.onMenu();
        });
        expect(treeText(renderer.root)).toContain('使用说明');
        // ui/P2-10d：帮助内容按 v3 口径（测试搜索 / curl 导入已移除，仅剩四段）。
        const helpText = treeText(renderer.root);
        for (const section of ['启用开关', '引擎优先级', '模板与自定义引擎', '密钥安全']) {
            expect(helpText).toContain(section);
        }
        expect(helpText).toContain('{{apiKey}}');
        expect(helpText).not.toContain('测试消耗配额');
        expect(helpText).not.toContain('curl');
    });

    it('排序写库失败：toast 报错，不静默吞掉', async () => {
        mockSetEngineOrder.mockRejectedValueOnce(new Error('盘炸了'));
        const {renderer} = await renderScreen();

        await enterBatch(renderer.root, CUSTOM_ID);
        await pressCapsuleItem(renderer.root, 'move-up');

        expect(mockShowToast).toHaveBeenCalledWith('调整顺序失败：盘炸了', {kind: 'error'});
    });
});
