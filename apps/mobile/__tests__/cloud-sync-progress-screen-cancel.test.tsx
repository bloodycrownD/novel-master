/**
 * CloudSyncProgressScreen 取消入口（signal-abort-scope Step 14）。
 *
 * 断言三件事：进度中「取消」行存在、点击经
 * `Services.get().cloudSync.cancel()` 派发、取消后进度进
 * `*_cancelled` 终态且行消失、不弹错误 toast、不自动返回。
 *
 * 照 chat-config-screen-switch.test.tsx 的 TestRenderer 直测风格：service 换
 * 可控 promise（保留 reject 出口模拟 AbortError），面板 mock 成可读 state 的
 * 节点，避免 Animated 干扰断言。
 */
import React from 'react';
import {readFileSync} from 'fs';
import {join} from 'path';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {AbortError} from '@novel-master/core/common';
import {CloudSyncProgressUi} from '@/lib/logic/cloud-sync/cloud-sync-progress-ui';
import {CloudSyncProgressScreen} from '@/screens/cloud-sync/CloudSyncProgressScreen';

const CANCEL_ROW = 'cloud-sync-progress-cancel';

const mockShowToast = jest.fn();
const mockGoBack = jest.fn();
const mockReplace = jest.fn();
const mockAbort = jest.fn();
const mockRetryAndWait = jest.fn();
const mockSetStackOverride = jest.fn();
// 与真实 context 同款：runtime / navigation 必须是稳定引用，否则 effect
// 依赖（runtime、handleNeedPullFirst）每次渲染都变，setState 会把渲染打循环。

const mockNavigation = {goBack: mockGoBack, replace: mockReplace};
const mockNovelMaster = {retryAndWait: mockRetryAndWait};
let mockOp: 'pull' | 'push' = 'pull';
let mockRejectRun: ((error: unknown) => void) | undefined;

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            background: '#fff',
            surface: '#f5f5f5',
            text: '#111',
            textSecondary: '#666',
            textTertiary: '#999',
            border: '#ddd',
            borderLight: '#eee',
            bgSecondary: '#eee',
            primary: '#007aff',
            danger: '#f00',
        },
    }),
}))

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            background: '#fff',
            surface: '#f5f5f5',
            text: '#111',
            textSecondary: '#666',
            textTertiary: '#999',
            border: '#ddd',
            borderLight: '#eee',
            bgSecondary: '#eee',
            primary: '#007aff',
            danger: '#f00',
        },
    }),
}));

jest.mock('@/ui/toast/toast-context', () => ({
    useToast: () => ({showToast: mockShowToast}),
}));

// useRuntime 的 jest.mock 死替身已随 mobile-boundary 片1 收尾退役删除（hook 文件已删；
// 本屏 runtime 相关用法片8 已收编，context mock 只需 retryAndWait）。

jest.mock('@/components/app/novel-master-context', () => ({
    useNovelMaster: () => mockNovelMaster,
}));

jest.mock('@/components/context/HeaderContext', () => ({
    useStackOverrideSetter: () => mockSetStackOverride,
}));

jest.mock('@react-navigation/native', () => ({
    useFocusEffect: () => undefined,
    useNavigation: () => mockNavigation,
    useRoute: () => ({params: {op: mockOp}}),
}));

jest.mock('@/components/cloud-sync/CloudSyncProgressPanel', () => {
    const mockReact = require('react');
    return {
        CloudSyncProgressPanel: (props: {title: string; state: unknown}) =>
            mockReact.createElement('View', {
                testID: 'cloud-sync-progress-panel',
                title: props.title,
                state: props.state,
            }),
    };
});

// 与真实注册表同款：域服务对象必须是稳定引用，否则 effect 依赖每次渲染都变，
// setState 会把渲染打循环。
const mockCloudSync = {
    progressUi: CloudSyncProgressUi,
    cancel: (..._args: unknown[]) => mockAbort(..._args),
    pull: (..._args: unknown[]) =>
        new Promise<never>((_resolve, reject) => {
            mockRejectRun = reject;
        }),
    push: (..._args: unknown[]) =>
        new Promise<never>((_resolve, reject) => {
            mockRejectRun = reject;
        }),
};

// 屏幕已切 registry 具名取件：jest.mock registry + fake-services 槽（spec §10.1/§10.4）。
jest.mock('@/lib/service/registry', () => ({
    Services: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

import {fakeServices, resetFakeServices} from '../test-utils/fake-services';

// SettingsPage 读安全区给底部留白；测试没有 SafeAreaProvider，给零边距。
jest.mock('react-native-safe-area-context', () => ({useSafeAreaInsets: () => ({top: 0, right: 0, bottom: 0, left: 0})}));

beforeEach(() => {
    jest.clearAllMocks();
    resetFakeServices();
    fakeServices('cloudSync', mockCloudSync);
    mockOp = 'pull';
    mockRejectRun = undefined;
});

function renderScreen(): TestRenderer.ReactTestRenderer {
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
        renderer = TestRenderer.create(<CloudSyncProgressScreen />);
    });
    return renderer;
}

/** 最外层带该 testID 且挂了 onPress 的节点。 */
function tappable(root: TestRenderer.ReactTestRenderer, testID: string): TestRenderer.ReactTestInstance {
    const nodes = root.findAll(node => node.props && node.props.testID === testID && typeof node.props.onPress === 'function');
    expect(nodes.length).toBeGreaterThanOrEqual(1);
    return nodes[0];
}

const has = (root: TestRenderer.ReactTestRenderer, testID: string) => root.findAll(node => node.props && node.props.testID === testID).length > 0;

describe('CloudSyncProgressScreen 取消入口 — Step 14', () => {
    it('进度中显示取消行，点击经 Services.get().cloudSync.cancel() 派发', () => {
        const renderer = renderScreen();
        const cancelRow = tappable(renderer.root, CANCEL_ROW);
        expect(cancelRow.props.title).toBe('取消');

        act(() => {
            cancelRow.props.onPress();
        });

        expect(mockAbort).toHaveBeenCalledTimes(1);
    });

    it('取消后进度进 pull_cancelled 终态、按钮消失、不弹错误提示、不自动返回', async () => {
        const renderer = renderScreen();
        const onPress = tappable(renderer.root, CANCEL_ROW).props.onPress as () => void;

        await act(async () => {
            onPress();
            mockRejectRun?.(AbortError.create());
            await Promise.resolve();
            await Promise.resolve();
        });

        const panel = renderer.root.findByProps({
            testID: 'cloud-sync-progress-panel',
        });
        expect(panel.props.state).toMatchObject({
            op: 'pull',
            event: 'pull_cancelled',
            label: '拉取已取消',
            progress: 1,
        });
        expect(has(renderer.root, CANCEL_ROW)).toBe(false);
        expect(mockShowToast).not.toHaveBeenCalled();
        expect(mockGoBack).not.toHaveBeenCalled();
    });

    it('push 取消进入 push_cancelled 终态，同样静默收尾', async () => {
        mockOp = 'push';
        const renderer = renderScreen();
        const onPress = tappable(renderer.root, CANCEL_ROW).props.onPress as () => void;

        await act(async () => {
            onPress();
            mockRejectRun?.(AbortError.create());
            await Promise.resolve();
            await Promise.resolve();
        });

        expect(mockAbort).toHaveBeenCalledTimes(1);
        const panel = renderer.root.findByProps({
            testID: 'cloud-sync-progress-panel',
        });
        expect(panel.props.state).toMatchObject({
            op: 'push',
            event: 'push_cancelled',
            label: '推送已取消',
            progress: 1,
        });
        expect(has(renderer.root, CANCEL_ROW)).toBe(false);
        expect(mockShowToast).not.toHaveBeenCalled();
        expect(mockGoBack).not.toHaveBeenCalled();
    });

    it('取消行文案走 settings.long_task.cancel descriptor（双端共享同一 key）', () => {
        const source = readFileSync(join(__dirname, '../src/screens/cloud-sync/CloudSyncProgressScreen.tsx'), 'utf8');
        expect(source).toMatch(/settingsTranslator\(\{key: 'settings\.long_task\.cancel'\}\)/);
    });
});
