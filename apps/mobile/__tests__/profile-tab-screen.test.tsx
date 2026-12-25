/**
 * 「我的」入口页：按领域分卡（行顺序与 testID）、单线图标不带 emoji、
 * 当前模型 / 智能体走弹层、跳转行走 parent.navigate、界面卡里明暗 / 跟随系统 /
 * 富文本 / 通知 / 通知权限（仅 Android）直接可改。
 *
 * 照 chat-config-screen-theme.test.tsx 的 TestRenderer 直测风格，行组件不 mock。
 */
import React from 'react';
import {Platform} from 'react-native';
import {describe, expect, it, jest, beforeEach, afterEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';

const mockSetMode = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockSetFollowSystem = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockShowToast = jest.fn();
// jest.mock 工厂引用的出作用域变量必须以 mock 开头；用例里直接改值切场景。
let mockManualMode: 'light' | 'dark' = 'light';
let mockFollowSystem = false;

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            background: '#fff',
            surface: '#f8f8f8',
            surfaceVariant: '#eee',
            text: '#111',
            textSecondary: '#666',
            textTertiary: '#999',
            border: '#ccc',
            borderLight: '#ddd',
            primary: '#007aff',
            danger: '#f00',
            alwaysWhite: '#fff',
            radiusFull: 999,
            menuCornerRadius: 12,
        },
        seedColor: '#007AFF',
        manualMode: mockManualMode,
        followSystem: mockFollowSystem,
        setFollowSystem: (...args: unknown[]) => mockSetFollowSystem(...args),
        setMode: (...args: unknown[]) => mockSetMode(...args),
        previewSeedColor: jest.fn(),
        persistSeedColor: jest.fn(),
        clearSeedColor: jest.fn(),
    }),
}));

const mockNavigate = jest.fn();
const mockParentNavigate = jest.fn();

jest.mock('@react-navigation/native', () => {
    const mockReact = require('react');
    return {
        // 挂载时执行一次，对齐真实 focus 语义（每渲染都跑会触发 refresh 无限循环）
        useFocusEffect: (cb: () => void | (() => void)) => {
            mockReact.useEffect(cb, []);
        },
        createNavigationContainerRef: () => ({}),
        useNavigation: () => ({navigate: mockNavigate, getParent: () => ({navigate: mockParentNavigate})}),
    };
});

jest.mock('react-native-safe-area-context', () => ({...jest.requireActual('react-native-safe-area-context') as typeof import('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

jest.mock('@/components/chrome/AppHeader', () => ({AppHeader: () => null}));
jest.mock('@/lib/hooks/common/useDismissOverlaysOnBlur', () => ({useDismissOverlaysOnBlur: jest.fn()}));

// 两个弹层只断言 visible 与 onSelected 接线，不渲染内部列表。
const mockModelPicker = jest.fn<(props: {visible: boolean; onSelected: () => void}) => void>();
const mockAgentPicker = jest.fn();
jest.mock('@/components/provider/ModelPickerModal', () => ({
    ModelPickerModal: (props: {visible: boolean; onSelected: () => void}) => {
        mockModelPicker(props);
        return null;
    },
}));
jest.mock('@/components/agents/AgentPickerModal', () => ({
    AgentPickerModal: (props: {visible: boolean}) => {
        mockAgentPicker(props);
        return null;
    },
}));

// 行组件（ui/preference-row）的提示通道与页面共用同一个 mock。
jest.mock('@/ui/toast/toast-context', () => ({
    useToast: () => ({showToast: mockShowToast}),
}));

const mockGetCurrentModelId = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockModelQueryById = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockProviderQueryById = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockCurrentDisplayLabel = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockRichTextRead = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockRichTextWrite = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockNotificationsRead = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockNotificationsWrite = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockRetentionRead = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockRetentionWrite = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockSetResidentEnabled = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockEnsurePermission = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockGetPermissionStatus = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockRequestPermissionManually = jest.fn<(...args: unknown[]) => Promise<unknown>>();

// 页面已切 registry 取件（Container.get('chatConfig')/get('notifications')/…）：测试按槽给替身（spec §10.1），读未填槽即抛。
jest.mock('@/lib/container', () => ({Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)}}));
fakeServices('state', {getCurrentModelId: mockGetCurrentModelId});
fakeServices('modelService', {queryById: mockModelQueryById});
fakeServices('providerService', {queryById: mockProviderQueryById});
fakeServices('agentsService', {currentDisplayLabel: mockCurrentDisplayLabel});
fakeServices('chatConfig', {richText: {read: mockRichTextRead, write: mockRichTextWrite}, notifications: {read: mockNotificationsRead, write: mockNotificationsWrite}, versionRetentionLimit: {read: mockRetentionRead, write: mockRetentionWrite}});
fakeServices('notifications', {setResidentEnabled: mockSetResidentEnabled, ensurePermission: mockEnsurePermission, getPermissionStatus: mockGetPermissionStatus, requestPermissionManually: mockRequestPermissionManually});

import {ProfileTabScreen} from '@/screens/profile/ProfileTabScreen';
import {fakeServices} from '../test-utils/fake-services';
import {UiHost, treeText} from './helpers/ui-test-utils';
import {coreT} from '@/lib/utils/i18n/core';

const ROW_IDS = ['profile-file-browser', 'profile-current-model', 'profile-providers', 'profile-current-agent', 'profile-agents', 'profile-mcp', 'profile-website', 'profile-skills', 'profile-storage', 'profile-cloud-sync', 'profile-token-stats', 'profile-version-retention', 'profile-chat-config', 'profile-smart-sort', 'profile-theme-mode', 'profile-follow-system', 'profile-theme-seed', 'profile-rich-text', 'profile-notifications', 'profile-about'];
const ROUTES: Record<string, string> = {
    'profile-file-browser': 'GlobalTemplate',
    'profile-providers': 'Providers',
    'profile-agents': 'AgentsSettings',
    'profile-mcp': 'McpServers',
    'profile-website': 'WebsiteSites',
    'profile-skills': 'SkillsSettings',
    'profile-storage': 'StorageConfig',
    'profile-cloud-sync': 'CloudSyncStorage',
    'profile-token-stats': 'TokenUsageStats',
    'profile-chat-config': 'ChatConfig',
    'profile-smart-sort': 'SmartSortRules',
    'profile-about': 'About',
};

const EMOJI = /\p{Extended_Pictographic}/u;

async function renderScreen() {
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(
            <UiHost>
                <ProfileTabScreen />
            </UiHost>,
        );
    });
    return renderer;
}

/** 等异步落盘的 promise 落定（toast 在 await 之后）。 */
async function flushAsync() {
    for (let i = 0; i < 6; i++) {
        await act(async () => {
            await Promise.resolve();
        });
    }
}

function findRow(root: TestRenderer.ReactTestInstance, testID: string): TestRenderer.ReactTestInstance {
    const hits = root.findAll(node => node.props.testID === testID && typeof node.props.onPress === 'function');
    expect(hits.length).toBeGreaterThan(0);
    return hits[0];
}

/** 步进器加减按钮（onPressIn/onPressOut 形态），节点有合成层与宿主层两份，取第一份。 */
function tappable(root: TestRenderer.ReactTestInstance, testID: string): TestRenderer.ReactTestInstance {
    const hits = root.findAll(node => node.props.testID === testID && typeof node.props.onPressIn === 'function');
    expect(hits.length).toBeGreaterThan(0);
    return hits[0];
}

function findTab(root: TestRenderer.ReactTestInstance, value: string): TestRenderer.ReactTestInstance {
    const hits = root.findAll(node => node.props.testID === `profile-theme-mode-segment-${value}` && node.props.accessibilityRole === 'tab');
    expect(hits.length).toBeGreaterThan(0);
    return hits[0];
}

const REAL_OS = Platform.OS;
afterEach(() => {
    Object.defineProperty(Platform, 'OS', {value: REAL_OS, configurable: true});
});

beforeEach(() => {
    jest.clearAllMocks();
    mockManualMode = 'light';
    mockFollowSystem = false;
    Object.defineProperty(Platform, 'OS', {value: 'ios', configurable: true});
    mockGetCurrentModelId.mockResolvedValue({ok: true, value: 'm1'});
    mockModelQueryById.mockResolvedValue({ok: true, value: {providerId: 'p1', modelName: 'GPT-5', enabled: true}});
    mockProviderQueryById.mockResolvedValue({ok: true, value: {id: 'p1', displayName: 'OpenAI'}});
    mockCurrentDisplayLabel.mockResolvedValue('写手');
    mockRichTextRead.mockResolvedValue(false);
    mockRichTextWrite.mockResolvedValue({ok: true, value: undefined});
    mockNotificationsRead.mockResolvedValue(false);
    mockNotificationsWrite.mockResolvedValue({ok: true, value: undefined});
    mockRetentionRead.mockResolvedValue(20);
    mockRetentionWrite.mockResolvedValue({ok: true, value: undefined});
    mockSetResidentEnabled.mockResolvedValue(undefined);
    mockEnsurePermission.mockResolvedValue(true);
    mockGetPermissionStatus.mockResolvedValue('authorized');
    mockRequestPermissionManually.mockResolvedValue('authorized');
    mockSetMode.mockResolvedValue({ok: true, value: undefined});
    mockSetFollowSystem.mockResolvedValue({ok: true, value: undefined});
});

describe('ProfileTabScreen 分卡与行', () => {
    it('按顺序渲染 10 张卡（文件浏览器、模型、智能体、MCP、搜索、技能、数据、对话偏好、界面、关于），每行 testID 存在，图标块下没有任何 emoji', async () => {
        const renderer = await renderScreen();
        const groups = renderer.root.findAllByProps({testID: 'profile-groups'})[0];
        // 分组卡片：PreferenceGroup 的卡片宿主 View（unistyles 解析后的单对象样式带 shadowColor）。
        const cards = groups.findAll(node => String(node.type) === 'View' && !Array.isArray(node.props.style) && node.props.style?.shadowColor != null);
        expect(cards.length).toBe(10);
        const orderedIds = cards.flatMap(card => card.findAll(node => (ROW_IDS as string[]).includes(node.props.testID)).map(node => node.props.testID).filter((id, index, all) => all.indexOf(id) === index));
        expect(orderedIds).toEqual(ROW_IDS);
        // 图标块：IconTile 的 40×40 View（unistyles 解析后的单对象样式）。
        const tiles = renderer.root.findAll(node => String(node.type) === 'View' && !Array.isArray(node.props.style) && node.props.style?.width === 40 && node.props.style?.height === 40);
        expect(tiles.length).toBe(20);
        expect(tiles.some(tile => EMOJI.test(treeText(tile)))).toBe(false);
        expect(treeText(renderer.root)).not.toMatch(EMOJI);
    });

    it('当前模型 / 智能体行显示服务返回的名称，点击打开对应弹窗，onSelected 后重新读取', async () => {
        const renderer = await renderScreen();
        expect(treeText(findRow(renderer.root, 'profile-current-model'))).toContain('GPT-5');
        expect(treeText(findRow(renderer.root, 'profile-current-agent'))).toContain('写手');

        act(() => {
            findRow(renderer.root, 'profile-current-model').props.onPress();
        });
        act(() => {
            findRow(renderer.root, 'profile-current-agent').props.onPress();
        });
        expect(mockModelPicker).toHaveBeenLastCalledWith(expect.objectContaining({visible: true}));
        expect(mockAgentPicker).toHaveBeenLastCalledWith(expect.objectContaining({visible: true}));

        mockModelQueryById.mockResolvedValue({ok: true, value: {providerId: 'p1', modelName: 'Claude', enabled: true}});
        const callsBefore = mockGetCurrentModelId.mock.calls.length;
        await act(async () => {
            mockModelPicker.mock.calls.at(-1)![0].onSelected();
        });
        expect(mockGetCurrentModelId.mock.calls.length).toBeGreaterThan(callsBefore);
        expect(treeText(findRow(renderer.root, 'profile-current-model'))).toContain('Claude');
    });

    it('跳转行各自调用 parent.navigate 并带正确路由名', async () => {
        const renderer = await renderScreen();
        for (const [testID, route] of Object.entries(ROUTES)) {
            mockParentNavigate.mockClear();
            act(() => {
                findRow(renderer.root, testID).props.onPress();
            });
            expect(mockParentNavigate).toHaveBeenCalledWith(route);
        }
        act(() => {
            findRow(renderer.root, 'profile-theme-seed').props.onPress();
        });
        expect(mockNavigate).toHaveBeenCalledWith('ThemePicker');
    });

    it('三条新键的分组标题卡：按行 testID 断言分组（模型卡 2 行、智能体卡 2 行、数据卡 4 行、对话偏好卡 2 行、界面卡 5 行（iOS））', async () => {
        const renderer = await renderScreen();
        // 分组卡片：PreferenceGroup 的卡片宿主 View；往上两层（Fragment → 分组 View）是分组，有小标题时第一个子节点是标题 Text。
        const cards = renderer.root.findAll(node => String(node.type) === 'View' && !Array.isArray(node.props.style) && node.props.style?.shadowColor != null);
        const titled = cards.map(card => ({group: card.parent!.parent!, card})).filter(({group}) => group.children.length === 2).map(({group, card}) => ({title: treeText(group.children[0]), rows: card.findAll(node => (ROW_IDS as string[]).includes(node.props.testID)).map(node => node.props.testID).filter((id, index, all) => all.indexOf(id) === index)}));
        // 三条新键的标题取 coreT 的返回值（core 重建前它回显键名），不写死文案。
        const title = (key: 'ui.nav.profile_agents' | 'ui.nav.profile_chat' | 'ui.nav.profile_appearance' | 'ui.common.model' | 'ui.nav.settings_data') => coreT({key});
        expect(titled).toEqual([
            {title: title('ui.common.model'), rows: ['profile-current-model', 'profile-providers']},
            {title: title('ui.nav.profile_agents'), rows: ['profile-current-agent', 'profile-agents']},
            {title: title('ui.nav.settings_data'), rows: ['profile-storage', 'profile-cloud-sync', 'profile-token-stats', 'profile-version-retention']},
            {title: title('ui.nav.profile_chat'), rows: ['profile-chat-config', 'profile-smart-sort']},
            {title: title('ui.nav.profile_appearance'), rows: ['profile-theme-mode', 'profile-follow-system', 'profile-theme-seed', 'profile-rich-text', 'profile-notifications']},
        ]);
    });
});

describe('ProfileTabScreen 版本保留上限行', () => {
    it('数据卡步进器 +1 提交走 versionRetentionLimit.write（20 → 21）', async () => {
        const renderer = await renderScreen();
        await act(async () => {
            tappable(renderer.root, 'profile-version-retention-stepper-inc').props.onPressIn();
            tappable(renderer.root, 'profile-version-retention-stepper-inc').props.onPressOut();
        });
        await flushAsync();
        expect(mockRetentionWrite).toHaveBeenCalledWith(21);
    });

    it('步进器不低于下限 1：值为 1 时再减不发起写入', async () => {
        mockRetentionRead.mockResolvedValue(1);
        const renderer = await renderScreen();
        await act(async () => {
            tappable(renderer.root, 'profile-version-retention-stepper-dec').props.onPressIn();
            tappable(renderer.root, 'profile-version-retention-stepper-dec').props.onPressOut();
        });
        await flushAsync();
        expect(mockRetentionWrite).not.toHaveBeenCalled();
    });
});

describe('ProfileTabScreen 界面卡', () => {
    it('跟随系统开启时明暗分段整体禁用', async () => {
        mockFollowSystem = true;
        const renderer = await renderScreen();
        expect(findTab(renderer.root, 'light').props.accessibilityState).toEqual({selected: true, disabled: true});
        expect(findTab(renderer.root, 'dark').props.accessibilityState).toEqual({selected: false, disabled: true});
    });

    it('点「深色」调 setMode("dark")；失败时回到原值并 toast「设置失败」', async () => {
        const renderer = await renderScreen();
        act(() => {
            findTab(renderer.root, 'dark').props.onPress();
        });
        expect(mockSetMode).toHaveBeenCalledTimes(1);
        expect(mockSetMode).toHaveBeenCalledWith('dark');
        await flushAsync();
        expect(mockShowToast).not.toHaveBeenCalled();

        // 落盘成功后 context 会给出新的手选值（mock 的 context 不会自己变，这里手动同步）。
        mockManualMode = 'dark';
        await act(async () => {
            renderer.update(
                <UiHost>
                    <ProfileTabScreen />
                </UiHost>,
            );
        });
        expect(findTab(renderer.root, 'dark').props.accessibilityState).toEqual({selected: true, disabled: false});

        mockManualMode = 'light';
        const fresh = await renderScreen();
        mockSetMode.mockResolvedValueOnce({ok: false, error: new Error('盘炸了')});
        act(() => {
            findTab(fresh.root, 'dark').props.onPress();
        });
        await flushAsync();
        expect(findTab(fresh.root, 'light').props.accessibilityState).toEqual({selected: true, disabled: false});
        expect(findTab(fresh.root, 'dark').props.accessibilityState).toEqual({selected: false, disabled: false});
        expect(mockShowToast).toHaveBeenCalledWith('设置失败：盘炸了', {kind: 'error'});
    });

    it('跟随系统开关提交到 setFollowSystem', async () => {
        const renderer = await renderScreen();
        act(() => {
            findRow(renderer.root, 'profile-follow-system-switch').props.onPress();
        });
        expect(mockSetFollowSystem).toHaveBeenCalledWith(true);
        await flushAsync();
    });

    it('富文本开关调 richText.write(true)，失败回到 false', async () => {
        const renderer = await renderScreen();
        const toggle = () => findRow(renderer.root, 'profile-rich-text-switch');
        expect(toggle().props.accessibilityState.checked).toBe(false);
        act(() => {
            toggle().props.onPress();
        });
        expect(mockRichTextWrite).toHaveBeenCalledWith(true);
        await flushAsync();
        expect(toggle().props.accessibilityState.checked).toBe(true);

        act(() => {
            toggle().props.onPress();
        });
        expect(mockRichTextWrite).toHaveBeenLastCalledWith(false);
        await flushAsync();
        mockRichTextWrite.mockResolvedValueOnce({ok: false, error: new Error('写不进')});
        act(() => {
            toggle().props.onPress();
        });
        await flushAsync();
        expect(mockRichTextWrite).toHaveBeenLastCalledWith(true);
        expect(toggle().props.accessibilityState.checked).toBe(false);
        expect(mockShowToast).toHaveBeenCalledWith('设置失败：写不进', {kind: 'error'});
    });

    it('通知开关成功后调 setResidentEnabled(true) 与 ensurePermission()', async () => {
        const renderer = await renderScreen();
        act(() => {
            findRow(renderer.root, 'profile-notifications-switch').props.onPress();
        });
        await flushAsync();
        expect(mockNotificationsWrite).toHaveBeenCalledWith(true);
        expect(mockSetResidentEnabled).toHaveBeenCalledWith(true);
        expect(mockEnsurePermission).toHaveBeenCalledTimes(1);
    });

    it('android 渲染通知权限行并显示已授权文案；ios 不渲染', async () => {
        Object.defineProperty(Platform, 'OS', {value: 'android', configurable: true});
        let renderer = await renderScreen();
        const row = findRow(renderer.root, 'profile-notification-permission');
        expect(treeText(row)).toContain(coreT({key: 'ui.chat_config.perm_granted'}));
        expect(mockGetPermissionStatus).toHaveBeenCalled();

        Object.defineProperty(Platform, 'OS', {value: 'ios', configurable: true});
        renderer = await renderScreen();
        expect(renderer.root.findAll(node => node.props.testID === 'profile-notification-permission')).toHaveLength(0);
    });

    it('denied 时点权限行走 requestPermissionManually，checking 后按回执翻新为已授权', async () => {
        Object.defineProperty(Platform, 'OS', {value: 'android', configurable: true});
        mockGetPermissionStatus.mockResolvedValue('denied');
        const renderer = await renderScreen();
        expect(treeText(findRow(renderer.root, 'profile-notification-permission'))).toContain(coreT({key: 'ui.chat_config.perm_denied'}));

        mockRequestPermissionManually.mockResolvedValue('authorized');
        act(() => {
            findRow(renderer.root, 'profile-notification-permission').props.onPress();
        });
        // 点击后即时切 checking：申请中的防重入标记。
        expect(treeText(findRow(renderer.root, 'profile-notification-permission'))).toContain(coreT({key: 'ui.chat_config.perm_pending'}));
        await flushAsync();
        expect(mockRequestPermissionManually).toHaveBeenCalledTimes(1);
        expect(treeText(findRow(renderer.root, 'profile-notification-permission'))).toContain(coreT({key: 'ui.chat_config.perm_granted'}));
    });

    it('checking 态点击不重复发起手动申请（防重入）', async () => {
        Object.defineProperty(Platform, 'OS', {value: 'android', configurable: true});
        // 权限查询不落定 → 权限行停留在 checking。
        mockGetPermissionStatus.mockReturnValue(new Promise<never>(() => undefined));
        const renderer = await renderScreen();
        expect(treeText(findRow(renderer.root, 'profile-notification-permission'))).toContain(coreT({key: 'ui.chat_config.perm_pending'}));
        act(() => {
            findRow(renderer.root, 'profile-notification-permission').props.onPress();
        });
        await flushAsync();
        // 非 denied（申请中）点击早退：不发起手动申请。
        expect(mockRequestPermissionManually).not.toHaveBeenCalled();
    });

    it('权限行 denied / pending 两态文案：未授权与申请中', async () => {
        Object.defineProperty(Platform, 'OS', {value: 'android', configurable: true});
        mockGetPermissionStatus.mockResolvedValue('denied');
        let renderer = await renderScreen();
        expect(treeText(findRow(renderer.root, 'profile-notification-permission'))).toContain(coreT({key: 'ui.chat_config.perm_denied'}));

        mockGetPermissionStatus.mockReturnValue(new Promise<never>(() => undefined));
        renderer = await renderScreen();
        expect(treeText(findRow(renderer.root, 'profile-notification-permission'))).toContain(coreT({key: 'ui.chat_config.perm_pending'}));
    });
});

