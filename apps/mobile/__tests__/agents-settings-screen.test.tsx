/**
 * 智能体设置页（AgentsSettingsScreen → AgentList）迁到 SettingsPage + Tabs + ListCard + BatchMode 后的页面级行为：
 * ① 主 / 子页签各自只显示对应行，子页签首行是真实 general 条目（批量态照普通条目可勾选）；
 * ② 「新建」在顶栏动作位（header override 的 action），把当前页签对应的 mode 传给 createBlank；
 * ③ 批量态靠长按行进入（「管理」按钮已退役）：顶栏标题换「已选 N 项」、返回键退出、动作位是全选开关，
 *    删除入口在底部操作胶囊（agents-batch-delete），选两行删除调两次 registry.delete；
 * ④ 失效行菜单只有删除且徽标是 warning 档；
 * ⑤ AgentEditor 只读形态（内置 general）没有保存栏且所有行禁用。
 * 照 mcp-server-detail-screen.test.tsx 的 TestRenderer 直测风格，行组件不 mock。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Text} from 'react-native';
import {Badge} from '@/ui/badge/Badge';
import {Result, AppError} from '@novel-master/core/common';
import {DEFAULT_SUBAGENT_DEFINITION} from '@novel-master/core/model/agent';
import type {SavedModel} from '@novel-master/core/model/provider';
import type {ProviderListItem} from '@novel-master/core/service/provider';
import type {AppConfirmChoice, AppConfirmRequest} from '@/lib/app-confirm';
import type {AgentMode} from '@/lib/model/agents/agent-editor-form';

import {coreT} from '@/lib/utils/i18n/core';
import {lightTheme} from '../src/ui/theme/tokens';
import {UiHost, openPopoverMenu, popoverItemLabels} from './helpers/ui-test-utils';

const TOKENS = {background: '#fff', surface: '#f8f8f8', surfaceVariant: '#eee', surfaceElevated: '#fff', text: '#111', textSecondary: '#666', textTertiary: '#999', border: '#ccc', borderLight: '#ddd', primary: '#007aff', primaryContainer: '#d6e6ff', onPrimaryContainer: '#003a70', onSurfaceVariant: '#444', danger: '#f00', alwaysWhite: '#fff', radiusFull: 999, menuCornerRadius: 12};
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));

const mockListAgentIds = jest.fn<(projectId?: string) => Promise<Result<readonly string[], AppError>>>();
const mockGetRawWire = jest.fn<(agentId: string) => Promise<Result<unknown | null, AppError>>>();
const mockDelete = jest.fn<(agentId: string, projectId?: string) => Promise<Result<void, AppError>>>();
const mockCreateBlank = jest.fn<(mode?: AgentMode) => Promise<Result<string, AppError>>>();
const mockNavigate = jest.fn();
const mockShowToast = jest.fn();

// 确认弹窗桥替身：批量删除用例里按「确认」自动收场（对齐旧 Alert 自动点删除钮的打法）。
const mockAppConfirm = jest.fn<(request: AppConfirmRequest) => Promise<AppConfirmChoice>>();
jest.mock('@/lib/app-confirm', () => ({AppConfirm: {confirm: (request: AppConfirmRequest) => mockAppConfirm(request)}}));

// 真实的 toast 文案格式化替换身保留（断言只比标题里的文案键）。
jest.mock('@/lib/errors/toast-message', () => ({ToastMessage: {toast: (title: string, error: unknown) => `${title}：${String(error)}`}}));
jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual<typeof import('react-native-safe-area-context')>('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));
jest.mock('@react-navigation/native', () => {
    const mockReact = require('react');
    return {
        useNavigation: () => ({navigate: mockNavigate, goBack: jest.fn(), push: jest.fn()}),
        useIsFocused: () => true,
        useFocusEffect: (cb: () => void | (() => void)) => mockReact.useEffect(cb, []),
    };
});
jest.mock('@/lib/hooks/common/useDismissOverlaysOnBlur', () => ({useDismissOverlaysOnBlur: () => undefined}));
jest.mock('@/lib/hooks/common/useBatchBackExit', () => ({useBatchBackExit: jest.fn()}));
// 顶栏覆盖：记下页面写出的覆盖内容供断言（blendWithPage / action）。
const headerOverrides: Array<Record<string, unknown> | undefined> = [];
jest.mock('@/components/context/HeaderContext', () => ({
    useStackOverrideSetter: () => (override: Record<string, unknown> | undefined) => headerOverrides.push(override),
}));
jest.mock('@/ui/dialog/TextPromptModal', () => ({TextPromptModal: () => null}));
jest.mock('@/ui/dialog/AppModal', () => {
    const mockReact = require('react');
    return {AppModal: ({children, visible}: {children?: React.ReactNode; visible?: boolean}) => (visible ? mockReact.createElement('View', null, children) : null)};
});

// 服务对象保持稳定引用（编辑器的 hook 以 agents 对象为依赖）；组件已切 registry 取件（spec §10.4），Container.get 接 fake-services 槽。
// 健康判定与文案 descriptor 真源在核心（§一表 2/4）：组件测试槽按公共替身件填充（键值回放，断言文本不变）。
const mockAgents = {registry: {listAgentIds: mockListAgentIds, getRawWire: mockGetRawWire, delete: mockDelete}, state: {getCurrentModelId: jest.fn<() => Promise<Result<string | undefined, AppError>>>().mockResolvedValue(Result.ok(undefined))}, createBlank: (mode?: AgentMode) => mockCreateBlank(mode), assessStoredConfig: fakeAssessStoredConfig, storedConfigLabels: fakeStoredConfigLabels};
const mockProviders = {list: jest.fn<() => Promise<Result<ProviderListItem[], AppError>>>().mockResolvedValue(Result.ok([])), modelLabelText: jest.fn<(savedModelId: string) => Promise<string>>().mockResolvedValue('gpt-4')};
const mockProviderModels = {savedList: jest.fn<(providerId: string) => Promise<Result<SavedModel[], AppError>>>().mockResolvedValue(Result.ok([]))};
jest.mock('@/lib/container', () => ({Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)}}));

import {fakeServices, resetFakeServices} from '../test-utils/fake-services';
import {fakeAssessStoredConfig, fakeStoredConfigLabels} from '../test-utils/agents-fakes';

import {AgentsSettingsScreen} from '@/screens/agents/AgentsSettingsScreen';
import {AgentEditorForm} from '@/components/agents/AgentEditorForm';

const wireById: Record<string, unknown> = {
    // general 是真实文件条目（listAgentIds 固定首位，Step 15 / 变更点 38）。
    general: {schemaVersion: 1, name: DEFAULT_SUBAGENT_DEFINITION.name, mode: 'subagent', prompts: {system: 'hi', persist: {}, dynamic: {}}},
    'agent-primary': {schemaVersion: 1, name: '主用体', mode: 'primary', prompts: {system: 'hi', persist: {}, dynamic: {}}},
    'agent-sub': {schemaVersion: 1, name: '子委派', mode: 'subagent', prompts: {system: 'hi', persist: {}, dynamic: {}}},
    // assess 判 invalid 的形态（无 name / 无合法 prompts 布局）。
    'agent-bad': {schemaVersion: 1, name: '   ', prompts: {blocks: {}}},
};

const has = (root: TestRenderer.ReactTestInstance, testID: string) => root.findAll(node => node.props?.testID === testID).length > 0;
/** 带 testID 且挂了按压回调的最外层节点（行、勾选框、页签、图标按钮）。 */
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

/** 带该 testID 且挂了勾选状态（PaperCheckbox 的 status）的节点。 */
function checkboxOf(root: TestRenderer.ReactTestInstance, testID: string): TestRenderer.ReactTestInstance {
    const nodes = root.findAll(node => node.props?.testID === testID && node.props.status != null);
    expect(nodes.length).toBeGreaterThanOrEqual(1);
    return nodes[0];
}

async function renderScreen() {
    mockListAgentIds.mockResolvedValue(Result.ok(['general', ...Object.keys(wireById).filter(id => id !== 'general')]));
    mockGetRawWire.mockImplementation((id: string) => Promise.resolve(Result.ok(wireById[id] ?? null)));
    mockCreateBlank.mockResolvedValue(Result.ok('agent-new'));
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(
            <UiHost>
                <AgentsSettingsScreen />
            </UiHost>,
        );
        for (let i = 0; i < 40; i++) {
            await Promise.resolve();
        }
    });
    return renderer;
}

describe('AgentsSettingsScreen', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        resetFakeServices();
        fakeServices('agents', mockAgents);
        fakeServices('providers', mockProviders);
        fakeServices('providerModels', mockProviderModels);
        headerOverrides.length = 0;
        // 确认弹窗自动按「确认」：被测的是批量删除后的 registry.delete 链。
        mockAppConfirm.mockResolvedValue('confirm');
    });

    it('① 顶栏与页面同底色；主 / 子页签各自只显示对应行；子页签首行是真实 general 条目，批量态照普通条目可勾选', async () => {
        const {root} = await renderScreen();

        expect(has(root, 'agents-settings')).toBe(true);
        expect(headerOverrides.at(-1)?.blendWithPage).toBe(true);
        expect(has(root, 'agent-row-agent-primary')).toBe(true);
        expect(has(root, 'agent-row-agent-sub')).toBe(false);
        expect(has(root, 'agent-row-general')).toBe(false);

        await press(root, 'agents-tab-subagent');
        expect(has(root, 'agent-row-agent-sub')).toBe(true);
        expect(has(root, 'agent-row-agent-primary')).toBe(false);
        const rows = root.findAll(node => typeof node.type === 'string' && typeof node.props.testID === 'string' && node.props.testID.startsWith('agent-row-'));
        expect(rows[0].props.testID).toBe('agent-row-general');
        expect(root.findAll(node => node.props?.testID === 'agent-row-general').at(-1)!.findAll(node => String(node.type) === 'Text').map(node => node.children.join('')).join('')).toContain(DEFAULT_SUBAGENT_DEFINITION.name);

        // 批量态（长按普通行进入）：general 真实条目照普通条目可勾选（哨兵「不可勾选」随合成行退役）。
        await longPress(root, 'agent-row-agent-sub');
        expect(has(root, 'agent-row-general-check')).toBe(true);
        expect(has(root, 'agent-row-agent-sub-check')).toBe(true);
    });

    it('② 「新建」在顶栏动作位：把当前页签对应的 mode 传给 createBlank，成功后进编辑器', async () => {
        const {root} = await renderScreen();

        await pressHeaderNew();
        expect(mockCreateBlank).toHaveBeenCalledTimes(1);
        expect(mockCreateBlank).toHaveBeenCalledWith('primary');
        expect(mockNavigate).toHaveBeenCalledWith('AgentEditor', {agentId: 'agent-new'});

        await press(root, 'agents-tab-subagent');
        await pressHeaderNew();
        expect(mockCreateBlank).toHaveBeenLastCalledWith('subagent');
    });

    it('② 新建失败只 toast「创建失败」，不跳转', async () => {
        const {root} = await renderScreen();
        mockCreateBlank.mockResolvedValue(Result.err(new AppError('INFRA_UNEXPECTED_ERROR', {detail: '写不进去'})));

        await pressHeaderNew();
        expect(mockShowToast).toHaveBeenCalledTimes(1);
        expect(String(mockShowToast.mock.calls[0][0])).toContain(coreT({key: 'ui.common.create_failed'}));
        expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('③ 长按进批量：顶栏标题换已选计数、返回键退出、动作位换全选开关；底部胶囊删除确认后逐条 registry.delete 并退出批量', async () => {
        const {root} = await renderScreen();
        mockDelete.mockResolvedValue(Result.ok(undefined));

        // 「管理」按钮退役：长按普通行进入批量。
        expect(has(root, 'agents-manage')).toBe(false);
        await longPress(root, 'agent-row-agent-primary');
        // 多选态：标题换成「已选 1 项」、返回键退出多选、动作位是全选开关（「新建」让位）。
        expect(headerOverrides.at(-1)?.title).toBe(coreT({key: 'ui.common.selected_count', params: {count: '1'}}));
        expect(typeof headerOverrides.at(-1)?.onBack).toBe('function');
        expect(headerOverrides.at(-1)?.action).toMatchObject({props: {testID: 'agents-batch-select-all'}});
        expect(headerOverrides.at(-1)?.action).not.toMatchObject({props: {testID: 'agents-new'}});

        // 长按已勾上 primary，再点 bad 行的勾选框；两行都呈勾选态。
        await press(root, 'agent-row-agent-bad-check');
        expect(checkboxOf(root, 'agent-row-agent-primary-check').props.status).toBe('checked');
        expect(checkboxOf(root, 'agent-row-agent-bad-check').props.status).toBe('checked');

        // 删除入口在底部操作胶囊上（agents-batch-delete）；勾着两行，可点，按下走确认弹窗。
        const deleteItem = root.findAll(node => node.props?.testID === 'agents-batch-delete' && typeof node.props.onPress === 'function')[0]!;
        expect(deleteItem.props.accessibilityLabel).toBe(coreT({key: 'ui.common.delete'}));
        expect(deleteItem.props.accessibilityState).toEqual({disabled: false});
        await act(async () => {
            deleteItem.props.onPress();
        });
        expect(mockAppConfirm).toHaveBeenCalledTimes(1);
        await act(async () => {
            for (let i = 0; i < 40; i++) {
                await Promise.resolve();
            }
        });

        expect(mockDelete).toHaveBeenCalledTimes(2);
        expect(mockDelete).toHaveBeenCalledWith('agent-primary');
        expect(mockDelete).toHaveBeenCalledWith('agent-bad');
        // 退出批量后顶栏标题与「新建」回来、胶囊收起。
        expect(headerOverrides.at(-1)?.title).toBeUndefined();
        expect(headerOverrides.at(-1)?.action).toMatchObject({props: {testID: 'agents-new'}});
        expect(has(root, 'agents-batch-capsule')).toBe(false);
    });

    it('④ 失效行：徽标是 warning 档的「配置失效」，行菜单只有删除（危险色）', async () => {
        const {root} = await renderScreen();

        const badRow = root.findAll(node => node.props?.testID === 'agent-row-agent-bad').at(-1)!;
        const badges = badRow.findAll(node => node.type === Badge);
        expect(badges).toHaveLength(1);
        expect(badges[0].props.tone).toBe('warning');
        expect(badges[0].props.children).toBe(coreT({key: 'label.agent.config_invalid'}));

        const card = await openPopoverMenu(root, 'agent-menu-agent-bad', 'agent-menu-content-agent-bad');
        expect(popoverItemLabels(card)).toEqual(['删除']);
        // 危险项：文字取 danger 色（unistyles 样式表解析后的单对象样式）。
        const item = card.findAll(node => node.props.accessibilityLabel === '删除' && typeof node.props.onPress === 'function').at(-1)!;
        const label = item.findAll(node => node.type === Text)[0]!;
        expect(label.props.style.color).toBe(lightTheme.danger);
    });

    it('⑤ AgentEditorForm 只读形态：没有保存栏，表单里的行与控件全部禁用（通用能力，生产链不再对 general 使用）', async () => {
        let renderer!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            renderer = TestRenderer.create(
                <UiHost>
                    <AgentEditorForm agentId="general" readOnly initialDefinition={DEFAULT_SUBAGENT_DEFINITION} />
                </UiHost>,
            );
            await new Promise(resolve => setTimeout(resolve, 0));
        });
        const root = renderer.root;

        expect(root.findAll(node => node.props?.testID === 'agent-editor-save-primary')).toHaveLength(0);
        expect(has(root, 'agent-editor-name')).toBe(true);
        expect(has(root, 'agent-editor-scope')).toBe(true);
        expect(has(root, 'agent-editor-tools-mode')).toBe(true);
        expect(has(root, 'agent-editor-system-enabled')).toBe(true);

        const controls = root.findAll(node => typeof node.props?.testID === 'string' && node.props.testID.startsWith('agent-editor-') && typeof node.props.disabled === 'boolean');
        expect(controls.length).toBeGreaterThan(10);
        for (const control of controls) {
            expect(control.props.disabled).toBe(true);
        }
        // 禁用的行：宿主节点不挂按压回调（点了不会弹输入框 / 选择器）。
        for (const control of controls.filter(node => typeof node.type === 'string')) {
            expect(control.props.onPress).toBeUndefined();
        }
        // 直填形态不走 registry 拉取（initialDefinition 已给定）。
        expect(mockGetRawWire).not.toHaveBeenCalled();
    });
});
