/**
 * CloudSyncConfigScreen 行组件 commit 模式后的屏幕侧行为（2026-12-04 去「保存」按钮
 * 改「改了就存」）：每行弹窗确认即整份 saveConfig 落盘——密钥行提交成功后输入清空
 * （行回「未填」）、其它字段提交时密钥留空沿用已存密钥（核心 saveConfig 口径）、
 * 未存过密钥时被「密钥必填」拦下（跨字段约束，屏上 hasSecretKey 预检）；
 * 「测试连接」测已落库配置（行组件 commit 模式下表单 = 已落库值）。
 * 照 mcp-server-detail-screen.test.tsx 的 TestRenderer 直测风格：行组件不 mock，断言走行与行内控件。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Result} from '@novel-master/core/common';
import type {CloudSyncConfig, CloudSyncConfigInput, CloudSyncTestOutcome} from '@novel-master/core/model/cloud-sync';
import {coreT} from '@/lib/utils/i18n/core';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {UiHost} from './helpers/ui-test-utils';

const TOKENS = {background: '#fff', surface: '#f8f8f8', surfaceElevated: '#fff', text: '#111', textSecondary: '#666', textTertiary: '#999', border: '#ccc', borderLight: '#ddd', bgSecondary: '#eee', primary: '#007aff', danger: '#f00', success: '#0a0', alwaysWhite: '#fff', radiusFull: 999};
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));
// 偏好行组件（ui/）从 ui/theme/ThemeContext 取主题。
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));

const mockShowToast = jest.fn();
jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));

jest.mock('@react-navigation/native', () => ({useFocusEffect: () => undefined, useNavigation: () => ({goBack: jest.fn()})}));
// SettingsPage 读安全区给底部留白；测试没有 SafeAreaProvider，给零边距（保留其余导出：paper 的 Provider 要读 SafeAreaInsetsContext）。
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual<Record<string, unknown>>('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

const mockGetConfig = jest.fn<() => Promise<Result<CloudSyncConfig, Error>>>();
const mockSaveConfig = jest.fn<(input: CloudSyncConfigInput) => Promise<Result<CloudSyncConfig, Error>>>();
const mockTestConnection = jest.fn<() => Promise<Result<CloudSyncTestOutcome, Error>>>();

// 页面以 Container.get('cloudSync') 的具名取用为稳定依赖；mock 必须回同一个对象，否则每次渲染都重新加载。
const mockCloudSync = {
    defaultPathPrefix: 'novel-master',
    getConfig: () => mockGetConfig(),
    saveConfig: (input: CloudSyncConfigInput) => mockSaveConfig(input),
    testConnection: () => mockTestConnection(),
};

// 屏幕已切 registry 具名取件：jest.mock registry + fake-services 槽（spec §10.1/§10.4）。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

import {fakeServices, resetFakeServices} from '../test-utils/fake-services';
import {CloudSyncConfigScreen} from '@/screens/cloud-sync/CloudSyncConfigScreen';

const SAVED_CONFIG: CloudSyncConfig = {endpoint: 'https://s3.example.com', bucket: 'nm', region: 'us-east-1', pathPrefix: 'novel-master', accessKeyId: 'ak', hasSecretKey: false, forcePathStyle: false, deviceLabel: 'phone', deviceId: '', enabled: false, lastSyncedRev: 0, lastPullAt: '', lastPushAt: '', lastPullResult: '', lastPushResult: ''};

/** 最外层带该 testID 且挂了按压回调（onPress）的节点。 */
function tappable(root: TestRenderer.ReactTestInstance, testID: string): TestRenderer.ReactTestInstance {
    const nodes = root.findAll(n => n.props && n.props.testID === testID && typeof n.props.onPress === 'function');
    expect(nodes.length).toBeGreaterThanOrEqual(1);
    return nodes[0];
}

/** 行基座节点（最外层带该 testID 且 props 里有 value / valueEmpty 的 PreferenceRow 实例）。 */
function rowOf(root: TestRenderer.ReactTestInstance, testID: string): TestRenderer.ReactTestInstance {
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

async function render(hasSecretKey = false) {
    mockGetConfig.mockResolvedValue(Result.ok({...SAVED_CONFIG, hasSecretKey}));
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

async function press(root: TestRenderer.ReactTestInstance, testID: string) {
    await act(async () => {
        tappable(root, testID).props.onPress();
    });
    await flush();
}

/** 模拟在行的弹窗里输入并点「确定」：直接调行传给弹窗的 onSubmit（弹窗内部由 ui 测试覆盖）。 */
async function typeRow(root: TestRenderer.ReactTestInstance, testID: string, value: string) {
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
    resetFakeServices();
    fakeServices('cloudSync', mockCloudSync);
    mockSaveConfig.mockResolvedValue(Result.ok({...SAVED_CONFIG, hasSecretKey: true}));
    mockTestConnection.mockResolvedValue(Result.ok({via: 'HeadBucket'}));
});

describe('CloudSyncConfigScreen · 提交校验（跨字段约束）', () => {
    it('密钥未存过时其它字段提交被拦（密钥必填），不调 saveConfig', async () => {
        const renderer = await render(false);
        expect(rowOf(renderer.root, 'cloud-sync-config-secret-key').props.valueEmpty).toBe(true);
        await typeRow(renderer.root, 'cloud-sync-config-endpoint', 'https://changed.example.com');
        expect(mockSaveConfig).not.toHaveBeenCalled();
        // 行组件的失败提示：设置失败：<原因（密钥必填）>。
        expect(mockShowToast).toHaveBeenCalledWith(expect.stringContaining(coreT({key: 'ui.cloud_sync.secret_required'})), {kind: 'error'});
    });

    it('页面根是 SettingsPage（testID cloud-sync-config），加载态不渲染表单行', async () => {
        mockGetConfig.mockImplementation(() => new Promise<Result<CloudSyncConfig, Error>>(() => undefined));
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
    it('成功 toast ui.cloud_sync.connected_done；测已落库配置（无入参）', async () => {
        const renderer = await render(true);
        await typeRow(renderer.root, 'cloud-sync-config-secret-key', 'sk-new');
        expect(mockSaveConfig).toHaveBeenCalledTimes(1);
        await press(renderer.root, 'cloud-sync-config-test');
        expect(mockTestConnection).toHaveBeenCalledTimes(1);
        expect(mockTestConnection).toHaveBeenCalledWith();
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

describe('CloudSyncConfigScreen · 逐字段提交', () => {
    it('密钥行确认即落盘：saveConfig 收新密钥，行内掩码显示提交值（父级追上清乐观值）', async () => {
        const renderer = await render();
        expect(rowOf(renderer.root, 'cloud-sync-config-secret-key').props.valueEmpty).toBe(true);
        await typeRow(renderer.root, 'cloud-sync-config-secret-key', 'sk-new');
        expect(mockSaveConfig).toHaveBeenCalledTimes(1);
        expect(mockSaveConfig.mock.calls[0][0]).toMatchObject({secretAccessKey: 'sk-new', deviceLabel: 'phone'});
        // 落库成功后表单保留提交值：安全行以掩码显示（有值），不再回「未填」。
        expect(rowOf(renderer.root, 'cloud-sync-config-secret-key').props.valueEmpty).toBe(false);
    });

    it('其它字段提交、密钥留空：saveConfig 收空 SK（核心沿用已存密钥）', async () => {
        const renderer = await render(true);
        await typeRow(renderer.root, 'cloud-sync-config-endpoint', 'https://changed.example.com');
        expect(mockSaveConfig.mock.calls[0][0]).toMatchObject({endpoint: 'https://changed.example.com', secretAccessKey: ''});
    });

    it('提交失败：行 toast 带 ui.common.set_failed 与原因（顶掉发起时的「已保存」）', async () => {
        mockSaveConfig.mockResolvedValue(Result.err(new Error('denied')));
        const renderer = await render(true);
        await typeRow(renderer.root, 'cloud-sync-config-endpoint', 'https://changed.example.com');
        // 发起时先弹「已保存」（行组件口径），失败 toast 随后把它顶掉。
        expect(mockShowToast.mock.calls.some(call => String(call[0]).includes('denied'))).toBe(true);
        expect(mockShowToast).toHaveBeenCalledWith(expect.stringContaining(coreT({key: 'ui.common.set_failed'})), {kind: 'error'});
    });
});
