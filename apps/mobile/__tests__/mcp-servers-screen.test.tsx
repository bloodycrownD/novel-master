/**
 * McpServersScreen 列表屏（迁到 ui/list-card 的 ListCard 后的屏幕侧行为）：
 *
 * - 顶栏与页面同底色（blendWithPage），「新建」在顶栏动作位上、与「?」帮助按钮并排，
 *  点击 navigate('McpServerDetail', undefined)；SettingsPage 的 headerAction 行不再渲染；
 * - 首载失败显示重试，点重试重新读；
 * - 空态走 ListStateView（testID mcp-servers-state）并带空态文案；
 * - 行开关乐观翻转 + 失败回滚，写库在途时全部行开关禁用（互斥连点）；
 *   保存后不再发起连接（7bcf7c3b4 退役连接状态机，列表页不展示连接状态、无状态徽标）；
 * - 行点击进详情；长按进多选（行尾开关换成勾选框），胶囊「删除」进删除确认。
 *
 * 行组件（ListCard）不 mock，断言走 testID 与树文本；TestRenderer 直测风格。
 * 读口是 `mcpService.queryByParams({})`（返回 DTO 行），写口 updateByParams / deleteById。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Result} from '@novel-master/core/common';
import {McpServer, McpServerDto} from '@novel-master/core/model/mcp';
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
const mockQueryByParams = jest.fn<() => Promise<unknown>>();
const mockUpdateByParams = jest.fn<(changes: unknown) => Promise<unknown>>();
const mockDeleteById = jest.fn<(serverId: string) => Promise<unknown>>();
// 现行端口面（7bcf7c3b4 后）：queryByParams 读 DTO 行、updateByParams / deleteById 写；无连接面成员。
const mockMcpService = {
    queryByParams: () => mockQueryByParams(),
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

/** 屏幕读的是 DTO 行（DO 全字段 + 已解析令牌 / 会话编号；列表页两个解析位恒 null）。 */
function dtoOf(servers: readonly McpServer[]): readonly McpServerDto[] {
    return servers.map(server => new McpServerDto(server, null, null));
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
    mockQueryByParams.mockImplementation(async () => Result.ok(dtoOf(mockServers)));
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
        mockQueryByParams.mockRejectedValueOnce(new Error('盘炸了'));
        const renderer = await render();
        const readsBefore = mockQueryByParams.mock.calls.length;
        expect(has(renderer.root, 'mcp-servers-state')).toBe(true);
        expect(treeText(renderer.root)).toContain('盘炸了');
        expect(treeText(renderer.root)).toContain(t('settings.mcp.list.retry.mobile'));

        await press(renderer.root, 'mcp-servers-state-action');

        expect(mockQueryByParams.mock.calls.length).toBeGreaterThan(readsBefore);
    });

    it('开关开 / 关都按行落库 enabled；保存后不发起任何连接（连接状态机已退役，7bcf7c3b4）', async () => {
        mockServers = [serverConfig('a', {enabled: false}), serverConfig('b')];
        const renderer = await render();
        const toggle = (id: string) => act(async () => {
            renderer.root.find(n => n.props.testID === `mcp-server-switch-${id}` && n.props.accessibilityState != null).props.onPress();
            for (let i = 0; i < 10; i++) {
                await Promise.resolve();
            }
        });

        await toggle('a');
        expect(mockUpdateByParams).toHaveBeenCalledWith(expect.objectContaining({id: 'a', enabled: true}));
        // 写库落定后再排空一轮微任务（乐观翻转的 rows 更新落地）。
        await act(async () => {
            for (let i = 0; i < 10; i++) {
                await Promise.resolve();
            }
        });

        await toggle('b');
        expect(mockUpdateByParams).toHaveBeenCalledWith(expect.objectContaining({id: 'b', enabled: false}));
    });

    it('开关写入失败：回滚并 toast 带原因', async () => {
        mockServers = [serverConfig('a')];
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

    it('某行开关写库在途时全部行开关禁用（互斥连点），落定后恢复', async () => {
        mockServers = [serverConfig('a'), serverConfig('b')];
        let releaseToggle: ((value: unknown) => void) | undefined;
        mockUpdateByParams.mockImplementationOnce(() => new Promise(resolve => {
            releaseToggle = resolve;
        }));
        const renderer = await render();
        const swOf = (id: string) => renderer.root.find(n => n.props.testID === `mcp-server-switch-${id}` && n.props.accessibilityState != null);

        await act(async () => {
            swOf('a').props.onPress();
            for (let i = 0; i < 10; i++) {
                await Promise.resolve();
            }
        });
        // 在途：两行开关都禁用（toggling 互斥，不是静默吞点击）。
        expect(swOf('a').props.accessibilityState.disabled).toBe(true);
        expect(swOf('b').props.accessibilityState.disabled).toBe(true);

        await act(async () => {
            releaseToggle?.(Result.ok(1));
            for (let i = 0; i < 10; i++) {
                await Promise.resolve();
            }
        });
        expect(swOf('a').props.accessibilityState.disabled).toBe(false);
        expect(swOf('b').props.accessibilityState.disabled).toBe(false);
    });

    it('行点击进详情；长按进多选，行尾开关换成勾选框，胶囊「删除」进删除确认，确认后删除并退出多选', async () => {
        mockServers = [serverConfig('a'), serverConfig('b')];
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
