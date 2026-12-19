/**
 * McpServersScreen 列表屏（迁到 ui/list-card 的 ListCard 后的屏幕侧行为）：
 *
 * - 顶栏与页面同底色（blendWithPage），「新建」在顶栏动作位上、与「?」帮助按钮并排，
 *  点击 navigate('McpServerDetail', undefined)；SettingsPage 的 headerAction 行不再渲染；
 * - 首载失败显示重试，点重试重新读；
 * - 空态走 ListStateView（testID mcp-servers-state）并带空态文案；
 * - 状态徽标：已连接 primary 档、其余 neutral 档，文案四态；
 * - 行开关打开成功后对该行发起 connect；关闭不发 connect；
 * - 行点击进详情；长按进多选（行尾开关换成勾选框），胶囊「删除」进删除确认。
 *
 * 行组件（ListCard）不 mock，断言走 testID 与树文本；照 mcp-servers-screen-connect-round.test.tsx 的 TestRenderer 直测风格。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Result} from '@novel-master/core/common';
import {McpServer, type McpServerStatus} from '@novel-master/core/model/mcp';
import {settingsTranslator} from '@/lib/utils/i18n/settings';
import {UiHost, treeText} from './helpers/ui-test-utils';

const TOKENS = {background: '#fff', bgSecondary: '#eee', surface: '#f8f8f8', surfaceElevated: '#fff', surfaceVariant: '#eee', text: '#111', textSecondary: '#666', textTertiary: '#999', border: '#ccc', borderLight: '#ddd', primary: '#007aff', primaryContainer: '#dcecff', danger: '#f00', success: '#0a0', alwaysWhite: '#fff', radiusFull: 999, menuCornerRadius: 12};
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual<Record<string, unknown>>('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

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

let mockServers: McpServer[] = [];
let mockStatuses: McpServerStatus[] = [];
const mockReload = jest.fn<() => Promise<unknown>>();
const mockConnectUnconnected = jest.fn(async () => undefined);
const mockConnect = jest.fn<(serverId: string) => Promise<unknown>>();
const mockUpdateByParams = jest.fn<(changes: unknown) => Promise<unknown>>();
const mockDeleteById = jest.fn<(serverId: string) => Promise<unknown>>();
const mockMcpService = {
    reload: () => mockReload(),
    listServersSync: () => mockServers,
    connectUnconnected: mockConnectUnconnected,
    serverStatuses: () => mockStatuses,
    connect: (serverId: string) => mockConnect(serverId),
    updateByParams: (changes: unknown) => mockUpdateByParams(changes),
    deleteById: (serverId: string) => mockDeleteById(serverId),
};

// 屏幕已切登记表取件（spec §10.4）：Container.get 接 fake-services 槽，mcpService 槽承接树内取用。
jest.mock('@/lib/container', () => ({Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)}}));
import {fakeServices} from '../test-utils/fake-services';
fakeServices('mcpService', mockMcpService);

import {McpServersScreen} from '@/screens/mcp/McpServersScreen';

function serverConfig(id: string, patch: {description?: string; enabled?: boolean} = {}): McpServer {
    return new McpServer(id, patch.description ?? '', patch.enabled ?? true, 'http', `https://${id}.example.com/mcp`, 'none', null, {timeoutMs: 120000});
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
                <McpServersScreen />
            </UiHost>,
        );
        for (let i = 0; i < 10; i++) {
            await Promise.resolve();
        }
    });
    return renderer;
}

async function press(root: TestRenderer.ReactTestInstance, testID: string) {
    await act(async () => {
        tappable(root, testID).props.onPress();
        for (let i = 0; i < 10; i++) {
            await Promise.resolve();
        }
    });
}

beforeEach(() => {
    jest.clearAllMocks();
    headerOverrides.length = 0;
    mockServers = [];
    mockStatuses = [];
    mockReload.mockImplementation(async () => Result.ok(mockServers));
    mockConnect.mockImplementation(async (serverId: string) => ({serverId, state: 'ready' as const}));
    mockUpdateByParams.mockResolvedValue(Result.ok(1));
    mockDeleteById.mockResolvedValue(Result.ok(undefined));
});

describe('McpServersScreen 列表屏', () => {
    it('「新建」在顶栏动作位：顶栏与页面同底色、与「?」帮助按钮并存，点击 navigate(\'McpServerDetail\', undefined)；headerAction 行不再渲染', async () => {
        const renderer = await render();
        expect(has(renderer.root, 'mcp-servers-header-action')).toBe(false);
        const override = headerOverrides.at(-1)!;
        expect(override.blendWithPage).toBe(true);
        expect(override.showMenu).toBe(true);
        expect(override.action).toMatchObject({props: {testID: 'mcp-servers-create'}});
        await act(async () => {
            (override.action as React.ReactElement<{onPress: () => void}>).props.onPress();
            for (let i = 0; i < 10; i++) {
                await Promise.resolve();
            }
        });
        expect(mockNavigate).toHaveBeenCalledWith('McpServerDetail', undefined);
        // 页面里没有带文案的创建按钮（创建入口只剩顶栏动作位）。
        expect(renderer.root.findAll(n => typeof n.props.onPress === 'function' && treeText(n) === t('settings.mcp.list.create')).length).toBe(0);
    });

    it('空态：显示 ListStateView 与空态文案，不渲染分组', async () => {
        const renderer = await render();
        expect(has(renderer.root, 'mcp-servers-state')).toBe(true);
        expect(treeText(renderer.root)).toContain(t('settings.mcp.list.empty'));
        expect(has(renderer.root, 'mcp-servers-group')).toBe(false);
    });

    it('首载失败显示重试，点重试重新读', async () => {
        mockReload.mockRejectedValueOnce(new Error('盘炸了'));
        const renderer = await render();
        const readsBefore = mockReload.mock.calls.length;
        expect(has(renderer.root, 'mcp-servers-state')).toBe(true);
        expect(treeText(renderer.root)).toContain('盘炸了');
        expect(treeText(renderer.root)).toContain(t('settings.mcp.list.retry.mobile'));

        await press(renderer.root, 'mcp-servers-state-action');

        expect(mockReload.mock.calls.length).toBeGreaterThan(readsBefore);
    });

    it('状态徽标：已连接 primary 档、其余 neutral 档；失败原因进副标题', async () => {
        mockServers = [serverConfig('a'), serverConfig('b', {description: '备用'}), serverConfig('c')];
        mockStatuses = [{serverId: 'a', state: 'ready'}, {serverId: 'b', state: 'disconnected', failure: {detail: '握手超时'} as McpServerStatus['failure']}, {serverId: 'c', state: 'connecting'}];
        const renderer = await render();

        const badgeOf = (id: string) => renderer.root.find(n => n.props.testID === `mcp-server-status-${id}`);
        expect(badgeOf('a').props.tone).toBe('primary');
        expect(badgeOf('b').props.tone).toBe('neutral');
        expect(badgeOf('c').props.tone).toBe('neutral');
        expect(treeText(badgeOf('a'))).toBe(t('settings.mcp.list.connected'));
        expect(treeText(badgeOf('b'))).toBe(t('settings.mcp.detail.status_disconnected'));
        expect(treeText(badgeOf('c'))).toBe(t('settings.mcp.list.connecting'));
        expect(tappable(renderer.root, 'mcp-server-row-b').props.subtitle).toBe(`备用 · 握手超时`);
        expect(tappable(renderer.root, 'mcp-server-row-a').props.subtitle).toBe('');
    });

    it('开关打开成功后对该行发起 connect；关闭不发 connect', async () => {
        mockServers = [serverConfig('a', {enabled: false}), serverConfig('b')];
        mockStatuses = [{serverId: 'a', state: 'disabled'}, {serverId: 'b', state: 'ready'}];
        const renderer = await render();
        const toggle = (id: string) => act(async () => {
            renderer.root.find(n => n.props.testID === `mcp-server-switch-${id}` && n.props.accessibilityState != null).props.onPress();
            for (let i = 0; i < 10; i++) {
                await Promise.resolve();
            }
        });

        await toggle('a');
        expect(mockUpdateByParams).toHaveBeenCalledWith(expect.objectContaining({id: 'a', enabled: true}));
        // 连接是在写库落定后的后续微任务里发起的，再排空一轮。
        await act(async () => {
            for (let i = 0; i < 10; i++) {
                await Promise.resolve();
            }
        });
        expect(mockConnect).toHaveBeenCalledWith('a');

        await toggle('b');
        expect(mockUpdateByParams).toHaveBeenCalledWith(expect.objectContaining({id: 'b', enabled: false}));
        expect(mockConnect).toHaveBeenCalledTimes(1);
    });

    it('开关写入失败：回滚并 toast 带原因', async () => {
        mockServers = [serverConfig('a')];
        mockStatuses = [{serverId: 'a', state: 'ready'}];
        mockUpdateByParams.mockResolvedValueOnce(Result.err(new Error('盘炸了')));
        const renderer = await render();
        const sw = () => renderer.root.find(n => n.props.testID === 'mcp-server-switch-a' && n.props.accessibilityState != null);
        expect(sw().props.accessibilityState.checked).toBe(true);

        await act(async () => {
            sw().props.onPress();
            for (let i = 0; i < 10; i++) {
                await Promise.resolve();
            }
        });

        expect(sw().props.accessibilityState.checked).toBe(true);
        expect(mockShowToast).toHaveBeenCalledWith(`${t('settings.mcp.toast.toggle_failed.mobile')}：盘炸了`, {kind: 'error'});
    });

    it('连接中的行开关禁用', async () => {
        mockServers = [serverConfig('a')];
        mockStatuses = [{serverId: 'a', state: 'connecting'}];
        const renderer = await render();
        const sw = renderer.root.find(n => n.props.testID === 'mcp-server-switch-a' && n.props.accessibilityState != null);
        expect(sw.props.accessibilityState.disabled).toBe(true);
    });

    it('行点击进详情；长按进多选，行尾开关换成勾选框，胶囊「删除」进删除确认，确认后删除并退出多选', async () => {
        mockServers = [serverConfig('a'), serverConfig('b')];
        mockStatuses = [{serverId: 'a', state: 'ready'}, {serverId: 'b', state: 'ready'}];
        const renderer = await render();
        expect(has(renderer.root, 'mcp-server-switch-a')).toBe(true);
        expect(has(renderer.root, 'mcp-server-menu-a')).toBe(false);

        await press(renderer.root, 'mcp-server-row-a');
        expect(mockNavigate).toHaveBeenCalledWith('McpServerDetail', {serverId: 'a'});

        // 长按进入多选：行尾开关让位给勾选框；点另一行是勾选而不是进详情。
        await act(async () => {
            renderer.root.findByProps({testID: 'mcp-server-row-a'}).props.onLongPress();
        });
        expect(has(renderer.root, 'mcp-server-switch-a')).toBe(false);
        expect(has(renderer.root, 'mcp-server-check-b')).toBe(true);
        await press(renderer.root, 'mcp-server-row-b');
        expect(mockNavigate).toHaveBeenCalledTimes(1);

        // 胶囊「删除」进确认弹窗，不直接删；确认后两个都删掉并退出多选。
        const deleteItem = renderer.root.findAll(node => node.props.testID === 'mcp-servers-batch-delete')[0];
        await act(async () => {
            deleteItem.props.onPress();
        });
        expect(treeText(renderer.root)).toContain(t('settings.mcp.delete_title'));
        expect(has(renderer.root, 'mcp-servers-delete-confirm')).toBe(true);
        expect(mockDeleteById).not.toHaveBeenCalled();
        await press(renderer.root, 'mcp-servers-delete-confirm');
        expect(mockDeleteById.mock.calls.map(call => call[0]).sort()).toEqual(['a', 'b']);
        expect(has(renderer.root, 'mcp-server-check-b')).toBe(false);
        expect(has(renderer.root, 'mcp-server-switch-a')).toBe(true);
    });
});
