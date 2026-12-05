/**
 * AgentList 双 tab（主智能体 / 子智能体）行为测试（T-M1/T-M2/T-M3）。
 *
 * 列表迁到 SettingsPage + Tabs + ListCard + BatchMode 后走真实组件渲染（照 mcp-server-detail-screen.test.tsx 的
 * TestRenderer 直测风格）：行 testID 是 `agent-row-<id>`，页签是 `agents-tab-<tab>`，
 * 批量态靠长按行进入；多选态顶栏标题换成「已选 N 项」、返回键退出、动作位是全选开关
 * （header override 的 action 是 `agents-batch-select-all`），删除入口在底部操作胶囊，不再另起 BatchBar。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {DEFAULT_SUBAGENT_DEFINITION} from '@novel-master/core/agent';
import {AGENT_LIST_LABELS} from '@novel-master/core/stored-config-validity';
import {coreT} from '@/i18n/core';
import {UiHost} from './helpers/ui-test-utils';

const TOKENS = {background: '#fff', surface: '#f8f8f8', surfaceVariant: '#eee', surfaceElevated: '#fff', text: '#111', textSecondary: '#666', textTertiary: '#999', border: '#ccc', borderLight: '#ddd', primary: '#007aff', primaryContainer: '#d6e6ff', onPrimaryContainer: '#003a70', onSurfaceVariant: '#444', danger: '#f00', alwaysWhite: '#fff', radiusFull: 999, menuCornerRadius: 12};
jest.mock('@/theme/ThemeProvider', () => ({useTheme: () => ({tokens: TOKENS})}));
// 偏好行组件（ui/）从 ui/theme/ThemeContext 取主题。
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));

const mockListAgentIds = jest.fn();
const mockGetRawWire = jest.fn();
const mockNavigate = jest.fn();
const mockShowToast = jest.fn();
let capturedMenuItems: ReadonlyArray<{label: string; action: string}> | undefined;

jest.mock('@/shell/providers/ToastHost', () => ({useToast: () => ({showToast: mockShowToast})}));
jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));
jest.mock('@react-navigation/native', () => {
    const mockReact = require('react');
    return {
        useNavigation: () => ({navigate: mockNavigate}),
        useFocusEffect: (cb: () => void | (() => void)) => mockReact.useEffect(cb, []),
    };
});
jest.mock('@/lib/hooks/common/useDismissOverlaysOnBlur', () => ({useDismissOverlaysOnBlur: () => undefined}));
jest.mock('@/lib/hooks/common/useBatchBackExit', () => ({useBatchBackExit: jest.fn()}));
// 顶栏覆盖：记下页面写出的覆盖内容供断言（blendWithPage / action）。
const headerOverrides: Array<Record<string, unknown> | undefined> = [];
jest.mock('@/navigation/HeaderContext', () => ({
    useStackOverrideSetter: () => (override: Record<string, unknown> | undefined) => headerOverrides.push(override),
}));
jest.mock('@/components/ui/TextPromptModal', () => ({TextPromptModal: () => null}));

jest.mock('@/lib/service/services', () => ({
    Services: {get: () => ({agents: {registry: {listAgentIds: mockListAgentIds, getRawWire: mockGetRawWire}, state: {getCurrentModelId: jest.fn().mockResolvedValue({ok: true, value: null})}}, providers: {modelLabel: jest.fn().mockResolvedValue({ok: true, value: 'gpt-4'})}})},
}));

// 行菜单只留「当前条目 + 选择回调」两个观测点：菜单项渲染成可点节点。
jest.mock('@/ui/sheet/BottomSheetMenu', () => {
    const mockReact = require('react');
    return {
        BottomSheetMenu: ({visible, items, onSelect}: {visible: boolean; items: ReadonlyArray<{label: string; action: string}>; onSelect: (action: string) => void}) => {
            if (!visible) return null;
            capturedMenuItems = items;
            return mockReact.createElement('View', {testID: 'bottom-sheet-menu'}, items.map(item => mockReact.createElement('Pressable', {key: item.action, testID: `menu-${item.action}`, onPress: () => onSelect(item.action)})));
        },
    };
});

import {AgentList} from '@/components/agent/AgentList';
import {createAgentsService} from '@/lib/service/agents/agents.service';

// mode 三档 + 缺省 + invalid 各一条：invalid 行无 def → 双边显示。
const wireById: Record<string, unknown> = {
    'agent-primary': {schemaVersion: 1, name: '主用体', mode: 'primary', prompts: {system: 'hi', persist: {}, dynamic: {}}, runtime: {maxSteps: 5}},
    'agent-sub': {schemaVersion: 1, name: '子委派', mode: 'subagent', prompts: {system: 'hi', persist: {}, dynamic: {}}, runtime: {maxSteps: 5}},
    'agent-all': {schemaVersion: 1, name: '全可用', mode: 'all', prompts: {system: 'hi', persist: {}, dynamic: {}}, runtime: {maxSteps: 5}},
    'agent-omit': {schemaVersion: 1, name: '缺省档', prompts: {system: 'hi', persist: {}, dynamic: {}}, runtime: {maxSteps: 5}},
    // assess 判 invalid 的形态（无 name / 无合法 prompts 布局）。
    'agent-bad': {schemaVersion: 1, name: '   ', prompts: {blocks: {}}},
};
const allIds = Object.keys(wireById);

const has = (root: TestRenderer.ReactTestInstance, testID: string) => root.findAll(node => node.props?.testID === testID).length > 0;
/** 带 testID 且挂了按压回调的最外层节点（行、页签、图标按钮）。 */
function tappable(root: TestRenderer.ReactTestInstance, testID: string): TestRenderer.ReactTestInstance {
    const nodes = root.findAll(node => node.props?.testID === testID && typeof node.props.onPress === 'function');
    expect(nodes.length).toBeGreaterThanOrEqual(1);
    return nodes[0];
}
async function press(root: TestRenderer.ReactTestInstance, testID: string) {
    await act(async () => {
        tappable(root, testID).props.onPress();
    });
}
/** 长按一行进入多选并勾上它（「管理」按钮已退役）。 */
async function longPress(root: TestRenderer.ReactTestInstance, testID: string) {
    await act(async () => {
        tappable(root, testID).props.onLongPress();
    });
}
/** 顶栏动作位（「新建」）在 header override 的 action 上；经捕获的最新 override 触发。 */
async function pressHeaderNew() {
    const override = headerOverrides.at(-1)!;
    await act(async () => {
        (override.action as React.ReactElement<{onPress: () => void}>).props.onPress();
    });
}
/** 收集子树里全部文本（宿主 Text 节点），用于整行文本断言。 */
function collectRowText(row: TestRenderer.ReactTestInstance): string {
    return row.findAll(node => node.type === 'Text').flatMap(node => node.children ?? []).filter((child): child is string => typeof child === 'string').join('');
}

async function renderAgentList(onCreate?: (tab: 'primary' | 'subagent') => void) {
    mockListAgentIds.mockResolvedValue(allIds);
    mockGetRawWire.mockImplementation((id: string) => Promise.resolve(wireById[id] ?? null));
    let renderer!: TestRenderer.ReactTestRenderer;
    // 等 reload 的异步链路（listAgentIds → getCurrentModelId → 逐 id getRawWire → modelLabel）落地。
    await act(async () => {
        renderer = TestRenderer.create(
            <UiHost>
                <AgentList onCreate={onCreate} />
            </UiHost>,
        );
        for (let i = 0; i < 40; i++) {
            await Promise.resolve();
        }
    });
    return renderer;
}

describe('AgentList tabs (T-M1/T-M2/T-M3)', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        capturedMenuItems = undefined;
        headerOverrides.length = 0;
    });

    it('T-M1 默认主 tab 只见 primary/all/缺省行；切子 tab 只见 subagent/all/缺省行；general 仅子 tab 可见', async () => {
        const {root} = await renderAgentList();

        // 主 tab：primary + all + 缺省 + invalid（invalid 无 def → 双边）。
        for (const id of ['agent-primary', 'agent-all', 'agent-omit', 'agent-bad']) {
            expect(has(root, `agent-row-${id}`)).toBe(true);
        }
        expect(has(root, 'agent-row-agent-sub')).toBe(false);
        expect(has(root, 'agent-row-general')).toBe(false);

        // 切子 tab：subagent + all + 缺省 + invalid + 合成 general。
        await press(root, 'agents-tab-subagent');
        for (const id of ['agent-sub', 'agent-all', 'agent-omit', 'agent-bad', 'general']) {
            expect(has(root, `agent-row-${id}`)).toBe(true);
        }
        expect(has(root, 'agent-row-agent-primary')).toBe(false);

        // 回主 tab 复核。
        await press(root, 'agents-tab-primary');
        expect(has(root, 'agent-row-agent-sub')).toBe(false);
        expect(has(root, 'agent-row-general')).toBe(false);
    });

    it('徽标：内置 general 挂「内置」、mode 归一为 all 的行挂「全部」、失效行只挂「配置失效」', async () => {
        const {root} = await renderAgentList();

        const rowText = (id: string) => collectRowText(root.findAll(node => node.props?.testID === `agent-row-${id}`)[0]);
        expect(rowText('agent-all')).toContain(coreT({key: 'ui.common.all'}));
        expect(rowText('agent-omit')).toContain(coreT({key: 'ui.common.all'}));
        expect(rowText('agent-primary')).not.toContain(coreT({key: 'ui.common.all'}));
        // 失效行只有一个徽标位：给「配置失效」，不再同时挂「全部」。
        expect(rowText('agent-bad')).toContain(coreT(AGENT_LIST_LABELS.configInvalid));
        expect(rowText('agent-bad')).not.toContain(coreT({key: 'ui.common.all'}));

        await press(root, 'agents-tab-subagent');
        expect(rowText('general')).toContain(coreT({key: 'ui.common.builtin'}));
    });

    it('T-M1 批量靠长按进入；批量态动作位是全选开关、底部胶囊出删除；批量态页签禁用、返回键退出批量：顶栏恢复原标题与「新建」', async () => {
        const onCreate = jest.fn();
        const {root} = await renderAgentList(onCreate);

        expect(headerOverrides.at(-1)?.title).toBeUndefined();
        expect(headerOverrides.at(-1)?.action).toMatchObject({props: {testID: 'agents-new'}});
        await longPress(root, 'agent-row-agent-primary');
        // 多选态：标题换成「已选 1 项」、返回键退出多选、动作位是全选开关（「新建」让位）。
        expect(headerOverrides.at(-1)?.title).toBe(coreT({key: 'ui.common.selected_count', params: {count: '1'}}));
        expect(typeof headerOverrides.at(-1)?.onBack).toBe('function');
        expect(headerOverrides.at(-1)?.action).toMatchObject({props: {testID: 'agents-batch-select-all'}});
        // 底部胶囊只有删除一颗；勾着 1 行，可点。
        const deleteItem = root.findAll(node => node.props?.testID === 'agents-batch-delete' && typeof node.props.onPress === 'function')[0]!;
        expect(deleteItem.props.accessibilityLabel).toBe(coreT({key: 'ui.common.delete'}));
        expect(deleteItem.props.accessibilityState).toEqual({disabled: false});

        // 批量态页签禁用（不能悄悄切走），只能经返回键退出多选。
        expect(root.findByProps({testID: 'agents-tab-subagent'}).props.accessibilityState).toEqual(expect.objectContaining({disabled: true}));
        act(() => {
            headerOverrides.at(-1)?.onBack?.();
        });
        // 退出批量后顶栏标题与「新建」都回来（新建带了当前 tab）、胶囊收起、页签恢复可点。
        expect(headerOverrides.at(-1)?.title).toBeUndefined();
        expect(headerOverrides.at(-1)?.action).toMatchObject({props: {testID: 'agents-new'}});
        expect(root.findByProps({testID: 'agents-tab-subagent'}).props.accessibilityState).toEqual(expect.objectContaining({disabled: false}));
        expect(has(root, 'agents-batch-capsule')).toBe(false);
    });

    it('T-M1 没传 onCreate 时顶栏动作位为空，且没有「管理」按钮', async () => {
        const {root} = await renderAgentList();

        expect(has(root, 'agents-new')).toBe(false);
        expect(has(root, 'agents-manage')).toBe(false);
        expect(headerOverrides.at(-1)?.action).toBeUndefined();
    });

    it('T-M2 onCreate 按当前 tab 透传（主 tab → primary，子 tab → subagent）', async () => {
        const onCreate = jest.fn();
        const {root} = await renderAgentList(onCreate);

        await pressHeaderNew();
        expect(onCreate).toHaveBeenCalledWith('primary');

        await press(root, 'agents-tab-subagent');
        await pressHeaderNew();
        expect(onCreate).toHaveBeenCalledWith('subagent');
    });

    it('T-M3 general 合成行仅子 tab 可见、无行菜单、批量态不可勾选，点击进只读编辑器详情', async () => {
        const {root} = await renderAgentList();

        expect(has(root, 'agent-row-general')).toBe(false);

        await press(root, 'agents-tab-subagent');
        const generalRow = root.findAll(node => node.props?.testID === 'agent-row-general')[0];
        // A-003 防回归：行内 meta 用短文案（双端对齐），不落完整 description 长文案。
        const generalRowText = collectRowText(generalRow);
        expect(generalRowText).toContain(coreT({key: 'ui.agent.general_note'}));
        expect(generalRowText).not.toContain('读写文件');

        // 行内没有「更多」菜单按钮（无删除/重命名/复制入口）。
        expect(has(root, 'agent-menu-general')).toBe(false);
        expect(has(root, 'bottom-sheet-menu')).toBe(false);

        // 批量态（长按普通子智能体行进入）：内置行不出勾选框、也不给长按入口。
        await longPress(root, 'agent-row-agent-sub');
        expect(has(root, 'agent-row-general-check')).toBe(false);
        expect(has(root, 'agent-row-agent-sub-check')).toBe(true);
        const batchRow = root.findAll(node => node.props?.testID === 'agent-row-general').at(-1)!;
        expect(batchRow.findAll(node => typeof node.props.onLongPress === 'function')).toHaveLength(0);
        // 批量态点内置行：不导航（也不可勾选）。
        mockNavigate.mockClear();
        await press(root, 'agent-row-general');
        expect(mockNavigate).not.toHaveBeenCalled();
        // 退出批量走顶栏返回键（override.onBack）。
        await act(async () => {
            (headerOverrides.at(-1)!.onBack as () => void)();
        });
        expect(headerOverrides.at(-1)?.title).toBeUndefined();
        expect(headerOverrides.at(-1)?.onBack).toBeUndefined();

        // 行点击 → AgentEditor 的 general sentinel（进入全禁用只读编辑器详情，
        // AgentEditorScreen 以出厂定义直填 AgentEditorForm readOnly 渲染）。
        mockNavigate.mockClear();
        await press(root, 'agent-row-general');
        expect(mockNavigate).toHaveBeenCalledWith('AgentEditor', {agentId: 'general'});
        expect(collectRowText(root.findAll(node => node.props?.testID === 'agent-row-general').at(-1)!)).toContain(DEFAULT_SUBAGENT_DEFINITION.name);
    });
});

describe('createBlankAgent mode 落库（T-M2）', () => {
    it('mode 传入时写进 upsert 定义；不传维持现行为（无 mode 字段）', async () => {
        const upsert = jest.fn(async () => ({ok: true, value: undefined}));
        const runtime = {registry: {listAgentIds: jest.fn().mockResolvedValue([]), get: jest.fn(), upsert}} as never;

        const agents = createAgentsService(runtime);
        await agents.createBlank('subagent', 'agent-x');
        expect(upsert).toHaveBeenCalledWith('agent-x', expect.objectContaining({mode: 'subagent'}));

        await agents.createBlank(undefined, 'agent-y');
        const defWithoutMode = upsert.mock.calls[1]![1] as {mode?: unknown};
        expect(defWithoutMode.mode).toBeUndefined();
    });
});
