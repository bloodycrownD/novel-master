/**
 * McpServerDetailScreen 迁到 ui/preference-row 后的屏幕侧行为：
 * 行组件不 mock，断言走行与行内控件（testID 同页面）。覆盖：编辑模式回填、步进器改草稿后保存的落库形态、
 * 新建模式的必填校验、bearer 密钥行与清除密钥、OAuth 状态与重新授权、工具启停的乐观更新与失败回滚。
 * 照 chat-config-screen-switch.test.tsx 的 TestRenderer 直测风格。
 *
 * 7bcf7c3b4 退役连接状态机后：读口是 queryById（DTO 行，工具清单在 server.tools 里）、
 * 保存 / 开关 / 授权成功不再触发连接（无「测试连接」行与传输方式分段行）；工具组新增「刷新工具」行。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Result} from '@novel-master/core/common';
import {McpServer, McpServerDto} from '@novel-master/core/model/mcp';
import {settingsTranslator} from '@/lib/utils/i18n/settings';
import {UiHost} from './helpers/ui-test-utils';
import {fakeServices, resetFakeServices} from '../test-utils/fake-services';

const TOKENS = {background: '#fff', surface: '#f8f8f8', surfaceElevated: '#fff', text: '#111', textSecondary: '#666', textTertiary: '#999', border: '#ccc', borderLight: '#ddd', primary: '#007aff', danger: '#f00', success: '#0a0', alwaysWhite: '#fff', radiusFull: 999};
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));
// 偏好行组件（ui/）从 ui/theme/ThemeContext 取主题。
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));

const mockShowToast = jest.fn();
jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual<Record<string, unknown>>('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

let mockServerId: string | undefined = 'demo';
const mockGoBack = jest.fn();
jest.mock('@react-navigation/native', () => {
    const mockReact = require('react');
    return {
        useFocusEffect: (cb: () => void | (() => void)) => mockReact.useEffect(cb, []),
        useIsFocused: () => true,
        useNavigation: () => ({goBack: mockGoBack}),
        useRoute: () => ({params: mockServerId == null ? undefined : {serverId: mockServerId}}),
    };
});
const mockHeaderOverrides: {action?: React.ReactNode}[] = [];
jest.mock('@/components/context/HeaderContext', () => ({useStackOverrideSetter: () => (override?: {action?: React.ReactNode}) => mockHeaderOverrides.push(override ?? {})}));

/** 服务器行里的工具清单（落库形态：完整定义 + 用户启停状态；没记录按启用处理）。 */
const TOOL_ROWS: Readonly<Record<string, {readonly description?: string; readonly status: 'enabled' | 'disabled'}>> = {a: {description: '工具 A', status: 'enabled'}, b: {status: 'enabled'}};

function makeServer(patch: {description?: string; enabled?: boolean; transportType?: 'http' | 'sse'; url?: string; authType?: 'none' | 'bearer' | 'oauth'; secretRef?: string | null; timeoutMs?: number; tools?: Readonly<Record<string, {readonly status: 'enabled' | 'disabled'}>>} = {}): McpServer {
    return new McpServer('demo', patch.description ?? '演示服务器', patch.enabled ?? true, patch.transportType ?? 'http', patch.url ?? 'https://example.com/mcp', patch.authType ?? 'none', patch.secretRef ?? (patch.authType === 'bearer' ? 'mcp/demo/bearer' : null), {timeoutMs: patch.timeoutMs ?? 120_000}, patch.tools ?? TOOL_ROWS);
}

const HTTP_SERVER = makeServer();

let mockServer: McpServer | undefined = HTTP_SERVER;
const mockInsert = jest.fn<(server: McpServer) => Promise<unknown>>();
const mockQueryById = jest.fn<(serverId: string) => Promise<unknown>>();
const mockUpdateByParams = jest.fn<(changes: unknown) => Promise<unknown>>();
const mockRename = jest.fn<(oldId: string, server: McpServer) => Promise<unknown>>();
const mockUpdateToolStatus = jest.fn<(serverId: string, toolName: string, status: string) => Promise<unknown>>();
const mockHasBearerKey = jest.fn<(serverId: string) => Promise<unknown>>();
const mockSetBearerKey = jest.fn<(serverId: string, key: string) => Promise<unknown>>();
const mockClearBearerKey = jest.fn<(serverId: string) => Promise<unknown>>();
const mockOauthAuthorized = jest.fn<(serverId: string) => Promise<unknown>>();
const mockOauthStart = jest.fn<(serverId: string) => Promise<unknown>>();
const mockDeleteById = jest.fn<(serverId: string) => Promise<unknown>>();

// 页面把 Container.get('mcpService') 当稳定依赖（生产里服务对象只建一次）；槽值必须回同一个对象，否则每次渲染都重新加载。
// 现行端口面（7bcf7c3b4 后）：queryById 读 DTO 行，无 listServersSync / serverTools / serverStatuses / connect。
const mockMcpService = {
    queryById: (serverId: string) => mockQueryById(serverId),
    updateToolStatus: (serverId: string, toolName: string, status: string) => mockUpdateToolStatus(serverId, toolName, status),
    insert: (server: McpServer) => mockInsert(server),
    updateByParams: (changes: unknown) => mockUpdateByParams(changes),
    renameById: (oldId: string, server: McpServer) => mockRename(oldId, server),
    deleteById: (serverId: string) => mockDeleteById(serverId),
    hasBearerKey: (serverId: string) => mockHasBearerKey(serverId),
    setBearerKey: (serverId: string, key: string) => mockSetBearerKey(serverId, key),
    clearBearerKey: (serverId: string) => mockClearBearerKey(serverId),
    authorized: (serverId: string) => mockOauthAuthorized(serverId),
    startOAuthInBrowser: (serverId: string) => mockOauthStart(serverId),
};

// 屏幕已切 registry 取件（Container.get('mcpService')）：测试按槽给替身（spec §10.1），读未填槽即抛。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

import {McpServerDetailScreen} from '@/screens/mcp/McpServerDetailScreen';

/** 最外层带该 testID 且挂了按压回调（onPress，或步进器 / 分段档位的 onPressIn）的节点。 */
function tappable(root: TestRenderer.ReactTestInstance, testID: string): TestRenderer.ReactTestInstance {
    const nodes = root.findAll(n => n.props && n.props.testID === testID && (typeof n.props.onPress === 'function' || typeof n.props.onPressIn === 'function'));
    expect(nodes.length).toBeGreaterThanOrEqual(1);
    return nodes[0];
}

/** 最外层带该 testID 的节点（行组件实例，props 里有 value / title / help）。 */
function rowOf(root: TestRenderer.ReactTestInstance, testID: string): TestRenderer.ReactTestInstance {
    const nodes = root.findAll(n => n.props && n.props.testID === testID);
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
                <McpServerDetailScreen />
            </UiHost>,
        );
        // load 有两段异步链（queryById 回填 + hasBearerKey/authorized 并行读），排空足量微任务。
        for (let i = 0; i < 10; i++) {
            await Promise.resolve();
        }
    });
    return renderer;
}

async function flush() {
    await act(async () => {
        for (let i = 0; i < 6; i++) {
            await Promise.resolve();
        }
    });
}

async function press(root: TestRenderer.ReactTestInstance, testID: string) {
    await act(async () => {
        tappable(root, testID).props.onPress();
        for (let i = 0; i < 6; i++) {
            await Promise.resolve();
        }
    });
    await flush();
}

beforeEach(() => {
    jest.clearAllMocks();
    // 屏幕读槽发生在渲染期：清场后按槽重填（spec §10.1，用例之间不串槽）。
    resetFakeServices();
    fakeServices('mcpService', mockMcpService);
    mockHeaderOverrides.length = 0;
    mockServerId = 'demo';
    mockServer = HTTP_SERVER;
    // 镜像语义：updateByParams 即更新 mockServer（提交后的静默回读 load 从这里取已存值）；queryById 把当前行包成 DTO 读出。
    mockQueryById.mockImplementation(async () => Result.ok(mockServer == null ? null : new McpServerDto(mockServer, null, null)));
    mockUpdateByParams.mockImplementation(async (changes: unknown) => {
        const c = changes as {id: string; description?: string; enabled?: boolean; transportType?: 'http' | 'sse'; url?: string; authType?: 'none' | 'bearer' | 'oauth'; secretRef?: string | null; settings?: {timeoutMs: number}};
        const base = mockServer;
        if (base != null) {
            mockServer = new McpServer(c.id, c.description ?? base.description, c.enabled ?? base.enabled, c.transportType ?? base.transportType, c.url ?? base.url, c.authType ?? base.authType, c.secretRef !== undefined ? c.secretRef : base.secretRef, c.settings ?? base.settings, base.tools, base.createdAtMs, Date.now());
        }
        return Result.ok(1);
    });
    mockInsert.mockResolvedValue(Result.ok(undefined));
    mockRename.mockResolvedValue(Result.ok({oauthMigrated: true}));
    mockUpdateToolStatus.mockResolvedValue(Result.ok(undefined));
    mockHasBearerKey.mockResolvedValue(Result.ok(false));
    mockSetBearerKey.mockResolvedValue(Result.ok(undefined));
    mockClearBearerKey.mockResolvedValue(Result.ok(undefined));
    mockOauthAuthorized.mockResolvedValue(Result.ok(false));
    mockOauthStart.mockResolvedValue(Result.ok(undefined));
    mockDeleteById.mockResolvedValue(Result.ok(undefined));
});

describe('McpServerDetailScreen · 分组卡片头（与服务商配置表单同款）', () => {
    it('三个分组的组名都是卡内第一行（连接组不带状态小字——连接状态机已退役）、认证组行尾是当前认证方式的图标（不重复写方式名）、工具组不带', async () => {
        const renderer = await render();
        // 带该 testID 的实例有两个（组件实例与它渲染的 View），只取最外层那个的文本。
        const headerTexts = (testID: string) => renderer.root.findAll(node => node.props?.testID === testID)[0].findAll(child => (child.type as string) === 'Text').map(node => String(node.props.children));
        expect(headerTexts('mcp-server-connection-header')).toEqual([t('settings.mcp.detail.connection_section')]);
        expect(headerTexts('mcp-server-auth-header')).toEqual([t('settings.mcp.detail.auth_section')]);
        // 行尾图标（Svg 会带嵌套的同 testID 节点，按「有」判定）。
        expect(renderer.root.findAll(node => node.props?.testID === 'mcp-server-auth-header')[0].findAll(node => node.props.testID === 'line-icon-ban').length).toBeGreaterThan(0);
        expect(headerTexts('mcp-server-tools-header')).toEqual([t('settings.mcp.detail.tools_section')]);
    });
});

describe('McpServerDetailScreen · 连接组', () => {
    it('编辑模式回填：ID / 描述 / 地址行显示已存值，超时步进器显示 120（传输方式不再上页，分段控件已退役）', async () => {
        const renderer = await render();
        expect(rowOf(renderer.root, 'mcp-server-id').props.preference.value).toBe('demo');
        expect(rowOf(renderer.root, 'mcp-server-description').props.preference.value).toBe('演示服务器');
        expect(rowOf(renderer.root, 'mcp-server-url').props.preference.value).toBe('https://example.com/mcp');
        expect(renderer.root.findAll(n => (n.type as string) === 'Text' && n.children[0] === '120').length).toBeGreaterThan(0);
        // 传输方式分段行已退役（transportType 只读自已存行，页面上不可改）。
        expect(has(renderer.root, 'mcp-server-transport-segment-http')).toBe(false);
    });

    it('编辑态即改即存：步进器 +5 秒落库 timeoutMs 125000；保存后不发起连接（连接状态机已退役，7bcf7c3b4）', async () => {
        const renderer = await render();
        // 步进器 commit 模式：每档落库一次（连点经 usePreferenceCommit 排队，最后一次为准）。
        await act(async () => {
            tappable(renderer.root, 'mcp-server-timeout-stepper-inc').props.onPressIn();
            tappable(renderer.root, 'mcp-server-timeout-stepper-inc').props.onPressOut();
        });
        await flush();
        expect(mockUpdateByParams).toHaveBeenCalledTimes(1);
        expect(mockUpdateByParams.mock.calls[0][0]).toMatchObject({id: 'demo', url: 'https://example.com/mcp', settings: {timeoutMs: 125_000}});
        // 行组件不弹 toast（弹窗行才发「已保存」）。
        expect(mockShowToast).not.toHaveBeenCalledWith(t('settings.mcp.toast.saved'), {kind: 'success'});
    });

    it('步进器不低于下限 1 秒（120 减一档是 115）：落库 timeoutMs 115000', async () => {
        const renderer = await render();
        await act(async () => {
            tappable(renderer.root, 'mcp-server-timeout-stepper-dec').props.onPressIn();
            tappable(renderer.root, 'mcp-server-timeout-stepper-dec').props.onPressOut();
        });
        await flush();
        expect(mockUpdateByParams.mock.calls[0][0]).toMatchObject({settings: {timeoutMs: 115_000}});
    });
});

describe('McpServerDetailScreen · 新建模式', () => {
    it('ID 为空直接保存：toast 必填、不落库；页面没有工具组，底部按钮是「新建」', async () => {
        mockServerId = undefined;
        mockServer = undefined;
        const renderer = await render();
        expect(has(renderer.root, 'mcp-server-tools')).toBe(false);
        expect(renderer.root.findAll(n => (n.type as string) === 'Text' && n.children[0] === t('settings.mcp.detail.create_action')).length).toBeGreaterThan(0);
        await press(renderer.root, 'mcp-server-detail-save-primary');
        expect(mockInsert).not.toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenCalledWith(t('settings.mcp.validation.id_required'), {kind: 'error'});
    });
});

describe('McpServerDetailScreen · 认证组', () => {
    it('bearer 且已存密钥：密钥行打码，清除密钥行走密钥库删除并提示', async () => {
        mockServer = makeServer({authType: 'bearer', secretRef: 'mcp/demo/bearer'});
        mockHasBearerKey.mockResolvedValue(Result.ok(true));
        const renderer = await render();
        const keyRow = rowOf(renderer.root, 'mcp-server-api-key');
        expect(keyRow.props.secure).toBe(true);
        await press(renderer.root, 'mcp-server-clear-key');
        expect(mockClearBearerKey).toHaveBeenCalledWith('demo');
        expect(mockShowToast).toHaveBeenCalledWith(t('settings.mcp.toast.key_cleared'), {kind: 'success'});
        // 清除后密钥行保留（入库提示走占位符），清除行消失
        expect(has(renderer.root, 'mcp-server-api-key')).toBe(true);
        expect(has(renderer.root, 'mcp-server-clear-key')).toBe(false);
    });

    it('none：没有密钥行与清除行，认证行显示当前项「无」', async () => {
        const renderer = await render();
        expect(has(renderer.root, 'mcp-server-api-key')).toBe(false);
        expect(rowOf(renderer.root, 'mcp-server-auth-type').props.preference.value).toBe('none');
        expect(rowOf(renderer.root, 'mcp-server-auth-type').props.items.map((item: {value: string; label: string}) => item.label)).toEqual([t('settings.mcp.detail.auth_none'), t('settings.mcp.detail.auth_bearer.mobile'), t('settings.mcp.detail.auth_oauth')]);
    });

    it('oauth：状态行显示未授权，重新授权行调 oauth.start', async () => {
        mockServer = makeServer({authType: 'oauth'});
        const renderer = await render();
        expect(rowOf(renderer.root, 'mcp-server-oauth-status').props.value).toBe(t('settings.mcp.detail.not_authorized'));
        await press(renderer.root, 'mcp-server-reauthorize');
        expect(mockOauthStart).toHaveBeenCalledWith('demo');
        expect(mockShowToast).toHaveBeenCalledWith(t('settings.mcp.toast.oauth_started'));
    });
});

describe('McpServerDetailScreen · 单线图标', () => {
    it('清除密钥 / 刷新工具 / 工具行用的是单线图标名，不再是 paper 图标名（测试连接行已随连接状态机退役）', async () => {
        mockServer = makeServer({authType: 'bearer', secretRef: 'mcp/demo/bearer'});
        mockHasBearerKey.mockResolvedValue(Result.ok(true));
        const renderer = await render();
        expect(rowOf(renderer.root, 'mcp-server-clear-key').props.icon).toBe('key-off');
        expect(rowOf(renderer.root, 'mcp-server-refresh-tools').props.icon).toBe('refresh');
        expect(rowOf(renderer.root, 'mcp-server-tool-a').props.icon).toBe('sliders');
        expect(rowOf(renderer.root, 'mcp-server-tool-b').props.icon).toBe('sliders');
        expect(has(renderer.root, 'mcp-server-test-connection')).toBe(false);
    });

    it('重新授权行用 refresh 单线图标', async () => {
        mockServer = makeServer({authType: 'oauth'});
        const renderer = await render();
        expect(rowOf(renderer.root, 'mcp-server-reauthorize').props.icon).toBe('refresh');
    });
});

describe('McpServerDetailScreen · 工具组', () => {
    it('每个工具一行开关：启用的工具 checked=true；关掉它调 updateToolStatus(id, 工具, disabled)', async () => {
        const renderer = await render();
        const sw = renderer.root.find(n => n.props.testID === 'mcp-server-tool-a-switch' && n.props.accessibilityState != null);
        expect(sw.props.accessibilityState.checked).toBe(true);
        await press(renderer.root, 'mcp-server-tool-a');
        expect(mockUpdateToolStatus).toHaveBeenCalledWith('demo', 'a', 'disabled');
    });

    it('工具开关写入失败：回滚到原状态并提示', async () => {
        mockUpdateToolStatus.mockResolvedValueOnce(Result.err(new Error('盘炸了')));
        const renderer = await render();
        await press(renderer.root, 'mcp-server-tool-a');
        const sw = () => renderer.root.find(n => n.props.testID === 'mcp-server-tool-a-switch' && n.props.accessibilityState != null);
        expect(sw().props.accessibilityState.checked).toBe(true);
        expect(mockShowToast).toHaveBeenCalledWith(t('settings.mcp.toast.toggle_failed.mobile'), {kind: 'error'});
    });
});

describe('McpServerDetailScreen · 顶栏删除', () => {
    /** 顶栏动作位里的按钮（顶栏本体不在本测试树里，从交给顶栏的配置上取）。 */
    function headerDeleteButton(): {props: {onPress: () => void}} {
        const action = mockHeaderOverrides.at(-1)?.action as React.ReactElement<{onPress: () => void; testID?: string}> | undefined;
        expect(action?.props.testID).toBe('mcp-server-detail-delete');
        return action as unknown as {props: {onPress: () => void}};
    }

    it('编辑模式顶栏有「删除」：点它进确认弹窗，确认后删除服务器并回列表', async () => {
        mockDeleteById.mockResolvedValue(Result.ok(undefined));
        const renderer = await render();
        await act(async () => {
            headerDeleteButton().props.onPress();
        });
        expect(has(renderer.root, 'mcp-server-detail-delete-confirm-confirm')).toBe(true);
        expect(mockDeleteById).not.toHaveBeenCalled();
        await press(renderer.root, 'mcp-server-detail-delete-confirm-confirm');
        expect(mockDeleteById).toHaveBeenCalledWith('demo');
        expect(mockGoBack).toHaveBeenCalledTimes(1);
        expect(mockShowToast).toHaveBeenCalledWith(t('settings.mcp.toast.deleted'), {kind: 'success'});
    });

    it('删除失败：留在本页并提示失败，不回列表', async () => {
        mockDeleteById.mockResolvedValue(Result.err(new Error('boom')));
        const renderer = await render();
        await act(async () => {
            headerDeleteButton().props.onPress();
        });
        await press(renderer.root, 'mcp-server-detail-delete-confirm-confirm');
        expect(mockGoBack).not.toHaveBeenCalled();
        expect(has(renderer.root, 'mcp-server-detail-delete-confirm-confirm')).toBe(true);
        expect(mockShowToast).toHaveBeenCalledWith(expect.any(String), {kind: 'error'});
    });

    it('新建模式顶栏没有「删除」', async () => {
        mockServerId = undefined;
        mockServer = undefined;
        await render();
        expect(mockHeaderOverrides.at(-1)?.action).toBeUndefined();
    });
});
