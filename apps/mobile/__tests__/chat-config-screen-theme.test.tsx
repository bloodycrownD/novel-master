/**
 * ChatConfigScreen 明暗模式行（顶栏主题切换按钮迁入）：
 * 行按手选值（manualMode）回显选中段，点「深色」调 context 的 setMode('dark')；
 * 跟随系统开启时整条分段禁用（明暗由系统决定，手选不生效）；落盘失败 toast。
 *
 * 照 chat-config-screen-switch.test.tsx 的 TestRenderer 直测风格；
 * FormField 与 Tabs 不 mock——断言「明暗模式」行的真实结构与 accessibilityState 的
 * selected / disabled（同 ui-tabs-badge.test.tsx 的取节点口径）。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';

const mockSetMode = jest.fn();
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
        setFollowSystem: jest.fn(),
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

jest.mock('@/components/profile/ProfileSwitchItem', () => {
    const mockReact = require('react');
    const {Switch, Text, View} = require('react-native');
    return {
        ProfileSwitchItem: (props: {label: string; value: boolean}) =>
            mockReact.createElement(
                View,
                null,
                mockReact.createElement(Text, null, `${props.label}:${props.value ? '开' : '关'}`),
                mockReact.createElement(Switch, {value: props.value}),
            ),
    };
});

jest.mock('@/components/profile/ProfileMenuItem', () => {
    const mockReact = require('react');
    const {Text, View} = require('react-native');
    return {
        ProfileMenuItem: (props: {label: string; value?: string}) =>
            mockReact.createElement(
                View,
                null,
                mockReact.createElement(Text, null, `${props.label}:${props.value ?? ''}`),
            ),
    };
});

jest.mock('@/components/form/FormTextInput', () => ({
    FormTextInput: () => null,
}));

jest.mock('@/components/form/ScreenFormLayout', () => {
    const mockReact = require('react');
    const {View} = require('react-native');
    return {
        ScreenFormLayout: ({children}: {children?: React.ReactNode}) =>
            mockReact.createElement(View, null, children),
    };
});

jest.mock('@/shell/providers/ToastHost', () => ({
    useToast: () => ({showToast: mockShowToast}),
}));

const mockGetLlmStreamEnabled = jest.fn();
const mockSetLlmStreamEnabled = jest.fn();
const mockGetSubagentStreamEnabled = jest.fn();
const mockSetSubagentStreamEnabled = jest.fn();
const mockGetThinkingContextEnabled = jest.fn();
const mockSetThinkingContextEnabled = jest.fn();
const mockGetConditions = jest.fn();
const mockSetConditions = jest.fn();

const mockRuntime = {
    preferences: {
        getLlmStreamEnabled: mockGetLlmStreamEnabled,
        setLlmStreamEnabled: mockSetLlmStreamEnabled,
        getSubagentStreamEnabled: mockGetSubagentStreamEnabled,
        setSubagentStreamEnabled: mockSetSubagentStreamEnabled,
        getThinkingContextEnabled: mockGetThinkingContextEnabled,
        setThinkingContextEnabled: mockSetThinkingContextEnabled,
    },
    compactionConditions: {
        getConditions: mockGetConditions,
        setConditions: mockSetConditions,
    },
};

jest.mock('@/hooks/useRuntime', () => ({
    useRuntime: () => mockRuntime,
}));

const mockReadBoolPref = jest.fn();
const mockWriteBoolPref = jest.fn();
const mockAppUi = {get: jest.fn(), set: jest.fn()};

jest.mock('@/lib/repository/impl/ui-pref.repository', () => ({
    UiPrefRepository: {
        readBoolPref: (...args: unknown[]) => mockReadBoolPref(...args),
        writeBoolPref: (...args: unknown[]) => mockWriteBoolPref(...args),
    },
}));

// 聊天配置经注册表取：core 偏好 / 压缩条件用 mock，富文本 / 消息通知走真实服务 + 上面被 mock 的仓储。
jest.mock('@/lib/service/services', () => ({
    Services: {
        // 取用 时才建服务：jest.mock 工厂在 import 阶段执行，早于上面几个 mock 常量的初始化。
        get: () => ({
            chatConfig: jest.requireActual('@/lib/service/chat-config/chat-config.service').createChatConfigService({preferences: mockRuntime.preferences, compaction: mockRuntime.compactionConditions, store: mockAppUi}),
            notifications: {setResidentEnabled: jest.fn().mockResolvedValue(undefined), ensurePermission: jest.fn().mockResolvedValue(true), getPermissionStatus: jest.fn().mockResolvedValue('authorized'), requestPermissionManually: jest.fn().mockResolvedValue('authorized')},
        }),
    },
}));

jest.mock('@/runtime/novel-master-context', () => ({
    useNovelMaster: () => ({appUi: mockAppUi, status: 'ready'}),
}));

import {ChatConfigScreen} from '@/screens/stack/ChatConfigScreen';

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

/** 取分段控件里指定档位的 tab 节点（testID 按 prefix-value 生成，同 ui-tabs-badge 的口径取最外层）。 */
function findTab(root: TestRenderer.ReactTestInstance, value: string): TestRenderer.ReactTestInstance {
    const hits = root.findAll(node => node.props.testID === `chat-config-themeMode-${value}` && node.props.accessibilityRole === 'tab');
    expect(hits.length).toBeGreaterThan(0);
    return hits[0];
}

async function renderScreen() {
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(<ChatConfigScreen />);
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
    mockReadBoolPref.mockReset().mockResolvedValue(false);
    mockWriteBoolPref.mockReset().mockResolvedValue({ok: true, value: undefined});
    mockSetMode.mockReset().mockResolvedValue({ok: true, value: undefined});
});

describe('ChatConfigScreen 明暗模式行', () => {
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

    it('setMode 落盘失败：toast「保存失败」，不回滚本地状态（回显值由 context 管理）', async () => {
        mockSetMode.mockResolvedValueOnce({ok: false, error: new Error('盘炸了')});
        const renderer = await renderScreen();
        act(() => {
            findTab(renderer.root, 'dark').props.onPress();
        });
        await flushAsync();
        expect(mockShowToast).toHaveBeenCalledWith('保存失败：盘炸了');
    });
});
