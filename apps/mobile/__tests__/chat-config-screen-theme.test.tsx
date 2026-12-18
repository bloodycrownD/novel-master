/**
 * 「我的」入口页界面卡的明暗模式行（从 ChatConfigScreen 挪来）：
 * 行按手选值（manualMode）回显选中段，点「深色」调 context 的 setMode('dark')；
 * 跟随系统开启时整条分段禁用（明暗由系统决定，手选不生效）；落盘失败 toast。
 *
 * 照 chat-config-screen-switch.test.tsx 的 TestRenderer 直测风格；
 * 行组件不 mock——断言「明暗模式」行里分段控件的真实结构与 accessibilityState 的
 * selected / disabled（同 ui-tabs-badge.test.tsx 的取节点口径）。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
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
            primary: '#007aff',
            danger: '#f00',
            alwaysWhite: '#fff',
            radiusFull: 999,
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

jest.mock('@react-navigation/native', () => {
    const mockReact = require('react');
    return {
        // 挂载时执行一次，对齐真实 focus 语义（每渲染都跑会触发 refresh 无限循环）
        useFocusEffect: (cb: () => void | (() => void)) => {
            mockReact.useEffect(cb, []);
        },
        createNavigationContainerRef: () => ({}),
        useNavigation: () => ({navigate: mockNavigate}),
    };
});

// 行组件（ui/preference-row）的提示通道与页面共用同一个 ToastHost；这里给同一个 mock。
jest.mock('@/ui/toast/toast-context', () => ({
    useToast: () => ({showToast: mockShowToast}),
}));

// SettingsPage 读底部安全区给滚动留白；测试里没有 SafeAreaProvider，给固定 insets。
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual('react-native-safe-area-context') as typeof import('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

const mockGetLlmStreamEnabled = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockSetLlmStreamEnabled = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockGetSubagentStreamEnabled = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockSetSubagentStreamEnabled = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockGetThinkingContextEnabled = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockSetThinkingContextEnabled = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockGetConditions = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockSetConditions = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockGetPreference = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockSetPreference = jest.fn<(...args: unknown[]) => Promise<unknown>>();

// mockRuntime 是喂给 ChatConfigService 的偏好/压缩条件替身（下方 chatConfig 槽
// 用它装配真实服务）；ChatConfigScreen 自 mobile-boundary 片6 起不再经 useRuntime
// 取 runtime（就绪判定走 status），原 useRuntime 的 jest.mock 死替身已随 hook 退役删除。
// preferences 给全 PersistentPreferences 的九个成员：类型满足 + versionRetentionLimit 走 getPreference。
// 压缩条件给全 CompactionConditionsService 四成员：类型满足，用例只走 get/set 两口。
const mockRuntime = {
    preferences: {
        getLlmStreamEnabled: mockGetLlmStreamEnabled,
        setLlmStreamEnabled: mockSetLlmStreamEnabled,
        getSubagentStreamEnabled: mockGetSubagentStreamEnabled,
        setSubagentStreamEnabled: mockSetSubagentStreamEnabled,
        getThinkingContextEnabled: mockGetThinkingContextEnabled,
        setThinkingContextEnabled: mockSetThinkingContextEnabled,
        getUserVfsUnifiedToolTurn: jest.fn(),
        setUserVfsUnifiedToolTurn: jest.fn(),
        getPreference: mockGetPreference,
        setPreference: mockSetPreference,
    },
    compactionConditionsRepository: {
        getConditions: mockGetConditions,
        setConditions: mockSetConditions,
        shouldRequestCompaction: jest.fn(),
        getHideStartDepth: jest.fn(),
    },
};

const mockReadBoolPref = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockWriteBoolPref = jest.fn<(...args: unknown[]) => Promise<unknown>>();
// 富文本 / 消息通知的读写走 chatConfig 的 uiPref 依赖（方法体现取）：mock 打在 store 自己的
// readBoolPref / writeBoolPref 实例方法上（ui-pref fold 后 UiPrefStore 自带四 helper）。
const mockAppUi = {get: jest.fn(), set: jest.fn(), readBoolPref: (...args: unknown[]) => mockReadBoolPref(...args), writeBoolPref: (...args: unknown[]) => mockWriteBoolPref(...args)};

// 入口页在焦点上读当前模型 / 智能体名称。
const mockGetCurrentModelId = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockModelLabel = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockCurrentDisplayLabel = jest.fn<(...args: unknown[]) => Promise<unknown>>();

// 页面已切 registry 取件（Container.get('chatConfig')/get('notifications')/…）：测试按槽给替身
// （spec §10.1），读未填槽即抛。chatConfig 行用上面同一套 mock 装配真实服务：core 偏好 /
// 压缩条件用 mock，富文本 / 消息通知走真实服务 + mockAppUi 上的偏好读写。
jest.mock('@/lib/container', () => ({Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)}}));
fakeServices('providers', {state: {getCurrentModelId: mockGetCurrentModelId}, modelLabelText: mockModelLabel});
fakeServices('agents', {currentDisplayLabel: mockCurrentDisplayLabel});
fakeServices('preferences', mockRuntime.preferences);
fakeServices('compactionConditionsRepository', mockRuntime.compactionConditionsRepository);
fakeServices('uiPrefRepository', mockAppUi);
fakeServices('chatConfig', new (jest.requireActual<typeof import('@/lib/service/chat-config/impl/chat-config.service')>('@/lib/service/chat-config/impl/chat-config.service').ChatConfigService)());
fakeServices('notifications', {
    setResidentEnabled: jest.fn<(enabled: boolean) => Promise<void>>().mockResolvedValue(undefined),
    ensurePermission: jest.fn<() => Promise<boolean>>().mockResolvedValue(true),
    getPermissionStatus: jest.fn<() => Promise<'authorized' | 'denied'>>().mockResolvedValue('authorized'),
    requestPermissionManually: jest.fn<() => Promise<'authorized' | 'denied'>>().mockResolvedValue('authorized'),
});

jest.mock('@/components/app/novel-master-context', () => ({
    useNovelMaster: () => ({appUi: mockAppUi, status: 'ready'}),
}));

import {ProfileTabScreen} from '@/screens/profile/ProfileTabScreen';
import {fakeServices} from '../test-utils/fake-services';

// 入口页的顶栏与两个弹层不需要渲染。
jest.mock('@/components/chrome/AppHeader', () => ({AppHeader: () => null}));
jest.mock('@/lib/hooks/common/useDismissOverlaysOnBlur', () => ({useDismissOverlaysOnBlur: () => undefined}));
jest.mock('@/components/provider/ModelPickerModal', () => ({ModelPickerModal: () => null}));
jest.mock('@/components/agents/AgentPickerModal', () => ({AgentPickerModal: () => null}));

import {UiHost} from './helpers/ui-test-utils';

/** 递归收集渲染树里全部展示文本。 */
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

/** 取分段控件里指定档位的 tab 节点（分段行的 testID 前缀是 `${行 testID}-segment`，testID 按 prefix-value 生成，同 ui-tabs-badge 的口径取最外层）。 */
function findTab(root: TestRenderer.ReactTestInstance, value: string): TestRenderer.ReactTestInstance {
    const hits = root.findAll(node => node.props.testID === `profile-theme-mode-segment-${value}` && node.props.accessibilityRole === 'tab');
    expect(hits.length).toBeGreaterThan(0);
    return hits[0];
}

/** 取带 testID 的可点宿主节点（开关 / 行）。 */
function findPressable(root: TestRenderer.ReactTestInstance, testID: string): TestRenderer.ReactTestInstance {
    const hits = root.findAll(node => node.props.testID === testID && typeof node.props.onPress === 'function');
    expect(hits.length).toBeGreaterThan(0);
    return hits[0];
}

const screen = () => (
    <UiHost>
        <ProfileTabScreen />
    </UiHost>
);

async function renderScreen() {
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(screen());
    });
    return renderer;
}

/** 等异步 setMode 的 promise 落定（toast 在 .then 里）。 */
async function flushAsync() {
    await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
    });
}

beforeEach(() => {
    jest.clearAllMocks();
    mockManualMode = 'light';
    mockFollowSystem = false;
    mockGetLlmStreamEnabled.mockReset().mockResolvedValue({ok: true, value: false});
    mockSetLlmStreamEnabled.mockReset().mockResolvedValue(undefined);
    mockGetSubagentStreamEnabled.mockReset().mockResolvedValue({ok: true, value: true});
    mockSetSubagentStreamEnabled.mockReset().mockResolvedValue(undefined);
    mockGetThinkingContextEnabled.mockReset().mockResolvedValue({ok: true, value: false});
    mockSetThinkingContextEnabled.mockReset().mockResolvedValue(undefined);
    mockGetConditions.mockReset().mockResolvedValue({ok: true, value: {schemaVersion: 4, enabled: false, tokenRatio: 0.8, hideStartDepth: 6}});
    mockSetConditions.mockReset().mockResolvedValue(undefined);
    mockGetPreference.mockReset().mockResolvedValue({ok: true, value: undefined});
    mockSetPreference.mockReset().mockResolvedValue(undefined);
    mockReadBoolPref.mockReset().mockResolvedValue(false);
    mockWriteBoolPref.mockReset().mockResolvedValue({ok: true, value: undefined});
    mockSetMode.mockReset().mockResolvedValue({ok: true, value: undefined});
    mockSetFollowSystem.mockReset().mockResolvedValue({ok: true, value: undefined});
    mockGetCurrentModelId.mockReset().mockResolvedValue({ok: true, value: undefined});
    mockModelLabel.mockReset().mockResolvedValue('');
    mockCurrentDisplayLabel.mockReset().mockResolvedValue('—');
});

describe('ProfileTabScreen 明暗模式行', () => {
    it('界面卡有明暗模式 / 跟随系统 / 主题色三行；跟随系统开关提交到 setFollowSystem，主题色行带当前色值', async () => {
        const renderer = await renderScreen();
        for (const testID of ['profile-theme-mode', 'profile-follow-system', 'profile-theme-seed']) {
            expect(renderer.root.findAll(node => node.props.testID === testID).length).toBeGreaterThan(0);
        }
        expect(treeText(findPressable(renderer.root, 'profile-theme-seed'))).toContain('#007AFF');
        act(() => {
            findPressable(renderer.root, 'profile-follow-system-switch').props.onPress();
        });
        expect(mockSetFollowSystem).toHaveBeenCalledWith(true);
        await flushAsync();
    });
    it('行渲染「明暗模式」标签与浅色/深色两段，初始手选 light 时「浅色」选中', async () => {
        const renderer = await renderScreen();
        const text = treeText(renderer.root);
        expect(text).toContain('明暗模式');
        expect(text).toContain('浅色');
        expect(text).toContain('深色');
        expect(findTab(renderer.root, 'light').props.accessibilityState).toEqual({selected: true, disabled: false});
        expect(findTab(renderer.root, 'dark').props.accessibilityState).toEqual({selected: false, disabled: false});
    });

    it('点「深色」调用 setMode("dark")，点「浅色」调用 setMode("light")', async () => {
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
            renderer.update(screen());
        });

        act(() => {
            findTab(renderer.root, 'light').props.onPress();
        });
        expect(mockSetMode).toHaveBeenLastCalledWith('light');
        await flushAsync();
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('跟随系统开启时分段整体禁用（明暗由系统决定，手选不生效）', async () => {
        mockFollowSystem = true;
        const renderer = await renderScreen();
        expect(findTab(renderer.root, 'light').props.accessibilityState).toEqual({selected: true, disabled: true});
        expect(findTab(renderer.root, 'dark').props.accessibilityState).toEqual({selected: false, disabled: true});
    });

    it('setMode 落盘失败：toast「设置失败」，回显值由 context 管理，分段回到 context 给的值', async () => {
        mockSetMode.mockResolvedValueOnce({ok: false, error: new Error('盘炸了')});
        const renderer = await renderScreen();
        act(() => {
            findTab(renderer.root, 'dark').props.onPress();
        });
        await flushAsync();
        expect(mockShowToast).toHaveBeenCalledWith('设置失败：盘炸了', {kind: 'error'});
        expect(findTab(renderer.root, 'light').props.accessibilityState).toEqual({selected: true, disabled: false});
    });
});
