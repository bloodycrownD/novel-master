/**
 * CloudSyncConfigScreen 迁到 ui/preference-row 后的屏幕侧行为（草稿表单 + 底部「保存配置」）：
 * 密钥未填且未保存过时保存被拦、测试连接的成功 / 失败提示、保存成功后密钥输入清空。
 * 照 mcp-server-detail-screen.test.tsx 的 TestRenderer 直测风格：行组件不 mock，断言走行与行内控件。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Result} from '@novel-master/core/errors';
import {coreT} from '@/i18n/core';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {UiHost} from './helpers/ui-test-utils';

const TOKENS = {background: '#fff', surface: '#f8f8f8', surfaceElevated: '#fff', text: '#111', textSecondary: '#666', textTertiary: '#999', border: '#ccc', borderLight: '#ddd', bgSecondary: '#eee', primary: '#007aff', danger: '#f00', success: '#0a0', alwaysWhite: '#fff', radiusFull: 999};
jest.mock('@/theme/ThemeProvider', () => ({useTheme: () => ({tokens: TOKENS})}));
// 偏好行组件（ui/）从 ui/theme/ThemeContext 取主题。
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));

const mockShowToast = jest.fn();
jest.mock('@/shell/providers/ToastHost', () => ({useToast: () => ({showToast: mockShowToast})}));
jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));

jest.mock('@react-navigation/native', () => ({useFocusEffect: () => undefined, useNavigation: () => ({goBack: jest.fn()})}));
// SettingsPage 读安全区给底部留白；测试没有 SafeAreaProvider，给零边距（保留其余导出：paper 的 Provider 要读 SafeAreaInsetsContext）。
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

const mockConfigGet = jest.fn();
const mockReadSecretKey = jest.fn();
const mockConfigSet = jest.fn();
const mockTestConnection = jest.fn();

// 页面以 Services.get().cloudSync.config 为稳定依赖；mock 必须回同一个对象，否则每次渲染都重新加载。
const mockCloudSync = {
    config: {
        defaultPathPrefix: 'novel-master',
        get: () => mockConfigGet(),
        readSecretKey: () => mockReadSecretKey(),
        set: (...args: unknown[]) => mockConfigSet(...args),
    },
    testConnection: (...args: unknown[]) => mockTestConnection(...args),
};

jest.mock('@/lib/service/services', () => ({
    Services: {get: () => ({cloudSync: mockCloudSync})},
}));

import {CloudSyncConfigScreen} from '@/screens/stack/CloudSyncConfigScreen';

const SAVED_CONFIG = {endpoint: 'https://s3.example.com', bucket: 'nm', region: 'us-east-1', pathPrefix: 'novel-master', accessKeyId: 'ak', secretKeySet: false, forcePathStyle: false, deviceLabel: 'phone'};

/** 最外层带该 testID 且挂了按压回调（onPress）的节点。 */
function tappable(root: TestRenderer.ReactTestRenderer, testID: string): TestRenderer.ReactTestInstance {
    const nodes = root.findAll(n => n.props && n.props.testID === testID && typeof n.props.onPress === 'function');
    expect(nodes.length).toBeGreaterThanOrEqual(1);
    return nodes[0];
}

/** 行基座节点（最外层带该 testID 且 props 里有 value / valueEmpty 的 PreferenceRow 实例）。 */
function rowOf(root: TestRenderer.ReactTestRenderer, testID: string): TestRenderer.ReactTestInstance {
    const nodes = root.findAll(n => n.props && n.props.testID === testID && 'valueEmpty' in n.props);
    expect(nodes.length).toBeGreaterThanOrEqual(1);
    return nodes[0];
}

async function flush() {
    await act(async () => {
        for (let i = 0; i < 6; i++) {
            await Promise.resolve();
        }
    });
}

async function render(secretKeySet = false) {
    mockConfigGet.mockResolvedValue(Result.ok({...SAVED_CONFIG, secretKeySet}));
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(
            <UiHost>
                <CloudSyncConfigScreen />
            </UiHost>,
        );
        await Promise.resolve();
        await Promise.resolve();
    });
    await flush();
    return renderer;
}

async function press(root: TestRenderer.ReactTestRenderer, testID: string) {
    await act(async () => {
        tappable(root, testID).props.onPress();
    });
    await flush();
}

/** 模拟在密钥行的弹窗里输入并点「确定」：直接调行传给弹窗的 onSubmit（弹窗内部由 ui 测试覆盖）。 */
async function typeRow(root: TestRenderer.ReactTestRenderer, testID: string, value: string) {
    await press(root, testID);
    const dialog = root.findAll(n => n.props && n.props.testID === `${testID}-dialog` && typeof n.props.onSubmit === 'function');
    expect(dialog.length).toBeGreaterThanOrEqual(1);
    await act(async () => {
        dialog[0].props.onSubmit(value);
    });
    await flush();
}

beforeEach(() => {
    jest.clearAllMocks();
    mockConfigSet.mockResolvedValue(Result.ok(undefined));
    mockTestConnection.mockResolvedValue(Result.ok(true));
    mockReadSecretKey.mockResolvedValue('sk-existing');
});

describe('CloudSyncConfigScreen · 保存校验', () => {
    it('密钥未填且未保存过时点保存被拦，提示 ui.cloud_sync.secret_required，不调 config.set', async () => {
        const renderer = await render(false);
        expect(rowOf(renderer.root, 'cloud-sync-config-secret-key').props.valueEmpty).toBe(true);
        await press(renderer.root, 'cloud-sync-config-save-primary');
        expect(mockConfigSet).not.toHaveBeenCalled();
        expect(mockReadSecretKey).not.toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenCalledWith(coreT({key: 'ui.cloud_sync.secret_required'}), {kind: 'error'});
    });

    it('页面根是 SettingsPage（testID cloud-sync-config），底部是「保存配置」动作栏，加载态不渲染表单行', async () => {
        mockConfigGet.mockImplementation(() => new Promise(() => undefined));
        let renderer!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            renderer = TestRenderer.create(
                <UiHost>
                    <CloudSyncConfigScreen />
                </UiHost>,
            );
        });
        expect(renderer.root.findAllByType(SettingsPage).map(node => node.props.testID)).toEqual(['cloud-sync-config']);
        expect(renderer.root.findAll(n => n.props.testID === 'cloud-sync-config-loading').length).toBeGreaterThan(0);
        expect(renderer.root.findAll(n => n.props.testID === 'cloud-sync-config-endpoint').length).toBe(0);
    });
});

describe('CloudSyncConfigScreen · 测试连接', () => {
    it('成功 toast ui.cloud_sync.connected_done，入参是当前表单', async () => {
        const renderer = await render();
        await typeRow(renderer.root, 'cloud-sync-config-secret-key', 'sk-new');
        await press(renderer.root, 'cloud-sync-config-test');
        expect(mockTestConnection).toHaveBeenCalledTimes(1);
        expect(mockTestConnection).toHaveBeenCalledWith({endpoint: 'https://s3.example.com', bucket: 'nm', region: 'us-east-1', pathPrefix: 'novel-master', accessKeyId: 'ak', secretAccessKey: 'sk-new', forcePathStyle: false, deviceLabel: 'phone'});
        expect(mockShowToast).toHaveBeenCalledWith(coreT({key: 'ui.cloud_sync.connected_done'}), {kind: 'success'});
    });

    it('失败 toast 带 ui.common.connect_failed 与原因', async () => {
        mockTestConnection.mockResolvedValue(Result.err(new Error('timeout')));
        const renderer = await render();
        await press(renderer.root, 'cloud-sync-config-test');
        expect(mockShowToast).toHaveBeenCalledTimes(1);
        expect(mockShowToast.mock.calls[0][0]).toContain(coreT({key: 'ui.common.connect_failed'}));
        expect(mockShowToast.mock.calls[0][0]).toContain('timeout');
    });

    it('测试连接抛异常时同样 toast 带原因', async () => {
        mockTestConnection.mockRejectedValue(new Error('network down'));
        const renderer = await render();
        await press(renderer.root, 'cloud-sync-config-test');
        expect(mockShowToast.mock.calls[0][0]).toContain('network down');
    });
});

describe('CloudSyncConfigScreen · 保存', () => {
    it('保存成功后密钥输入清空（行回到「未填」），toast ui.cloud_sync.config_saved', async () => {
        const renderer = await render();
        await typeRow(renderer.root, 'cloud-sync-config-secret-key', 'sk-new');
        expect(rowOf(renderer.root, 'cloud-sync-config-secret-key').props.valueEmpty).toBe(false);

        await press(renderer.root, 'cloud-sync-config-save-primary');
        expect(mockConfigSet).toHaveBeenCalledTimes(1);
        expect(mockConfigSet.mock.calls[0][0]).toMatchObject({secretAccessKey: 'sk-new', deviceLabel: 'phone'});
        expect(mockShowToast).toHaveBeenCalledWith(coreT({key: 'ui.cloud_sync.config_saved'}), {kind: 'success'});
        expect(rowOf(renderer.root, 'cloud-sync-config-secret-key').props.valueEmpty).toBe(true);
    });

    it('密钥留空但之前保存过：沿用已存密钥提交', async () => {
        const renderer = await render(true);
        await press(renderer.root, 'cloud-sync-config-save-primary');
        expect(mockReadSecretKey).toHaveBeenCalledWith();
        expect(mockConfigSet.mock.calls[0][0]).toMatchObject({secretAccessKey: 'sk-existing'});
    });

    it('保存失败 toast 带 ui.common.save_failed 与原因', async () => {
        mockConfigSet.mockResolvedValue(Result.err(new Error('denied')));
        const renderer = await render(true);
        await press(renderer.root, 'cloud-sync-config-save-primary');
        expect(mockShowToast.mock.calls[0][0]).toContain(coreT({key: 'ui.common.save_failed'}));
        expect(mockShowToast.mock.calls[0][0]).toContain('denied');
    });
});
