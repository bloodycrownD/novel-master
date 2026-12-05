/**
 * 智能排序规则列表页（ui 组件层版）行为测试：批量启用 / 禁用、内置规则行菜单没有删除、
 * 行内开关失败回滚并提示。多选入口是长按行（「管理」按钮已退役）；多选态顶栏标题换成
 * 「已选 N 项」、动作位是批量动作组（删除 + 全选，「启用 / 禁用」收进「更多」浮窗），
 * 「新建」在顶栏动作位、导入/导出/恢复默认收进顶栏菜单。行组件（ListCard / PreferenceSwitch）不 mock；
 * 底部菜单只记 props，断言走 items 与 onSelect；顶栏批量动作组直接读 override.action 的 props。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import type {SmartSortRule} from '@novel-master/core/smart-sort-rule';
import {coreT} from '@/i18n/core';
import type {SheetMenuItem} from '@/ui/sheet/BottomSheetMenu';

const mockListRules = jest.fn();
const mockSetEnabled = jest.fn();
const mockSetEnabledBatch = jest.fn();

jest.mock('@/lib/service/services', () => ({
    Services: {get: () => ({smartSortRule: {rule: {listRules: (...args: unknown[]) => mockListRules(...args), setEnabled: (...args: unknown[]) => mockSetEnabled(...args), setEnabledBatch: (...args: unknown[]) => mockSetEnabledBatch(...args)}}})},
}));

const TOKENS = {background: '#fff', surface: '#f8f8f8', surfaceElevated: '#fff', text: '#111', textSecondary: '#666', textTertiary: '#999', border: '#ddd', borderLight: '#eee', primary: '#007aff', danger: '#f00', alwaysWhite: '#fff', radiusFull: 999, menuCornerRadius: 12, tabBarBackground: '#fff'};
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));
jest.mock('@/theme/ThemeProvider', () => ({useTheme: () => ({tokens: TOKENS})}));

const mockShowToast = jest.fn();
jest.mock('@/shell/providers/ToastHost', () => ({useToast: () => ({showToast: mockShowToast})}));
jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({navigate: mockNavigate, goBack: jest.fn()}),
    // 底部菜单经 AppModal 渲染，它按「所在屏是否聚焦」决定挂不挂原生 Modal
    useIsFocused: () => true,
    // 页面靠 useFocusEffect 触发首次 reload；用 useEffect 语义避免每次渲染重触发
    useFocusEffect: (cb: () => void) =>
        require('react').useEffect(() => {
            cb();
        }, []),
}));

// 顶栏覆盖：记下页面写出的覆盖内容供断言（blendWithPage / showMenu / action）。
const headerOverrides: Array<Record<string, unknown> | undefined> = [];
jest.mock('@/navigation/HeaderContext', () => ({
    useStackOverrideSetter: () => (override: Record<string, unknown> | undefined) => headerOverrides.push(override),
}));
jest.mock('@/lib/hooks/common/useBatchBackExit', () => ({useBatchBackExit: jest.fn()}));

// SettingsPage 读底部安全区给滚动留白；测试里没有 SafeAreaProvider，给固定 insets。
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

// 页面同时挂两张底部菜单（行菜单、更多菜单），按是否可见取当前那张。
const sheetProps: {visible: boolean; items: SheetMenuItem[]; onSelect: (action: string) => void}[] = [];
jest.mock('@/ui/sheet/BottomSheetMenu', () => ({
    BottomSheetMenu: (props: {visible: boolean; items: SheetMenuItem[]; onSelect: (action: string) => void}) => {
        sheetProps.push(props);
        return null;
    },
}));

/** 多选态顶栏动作组（override.action）的 props 形状：BatchHeaderActions 的元素。 */
type BatchActionsElement = React.ReactElement<{
    testID: string;
    selectedCount: number;
    onDelete?: () => void;
    onSelectAll?: () => void;
    allSelected?: boolean;
    more?: ReadonlyArray<{label: string; onPress: () => void}>;
}>;

import {SmartSortRulesScreen} from '@/screens/stack/SmartSortRulesScreen';

const rule = (ruleId: string, patch: Partial<SmartSortRule> = {}) => ({ruleId, name: ruleId, pattern: '(\\d+)', flags: '', captureKind: 'smart', description: '', enabled: true, sortOrder: 0, createdAtMs: 0, updatedAtMs: 0, ...patch}) as SmartSortRule;

function has(root: TestRenderer.ReactTestInstance, testID: string) {
    return root.findAll(n => n.props && n.props.testID === testID).length > 0;
}

/** 最外层带该 testID 且挂了 onPress 回调的节点。 */
function tappable(root: TestRenderer.ReactTestInstance, testID: string): TestRenderer.ReactTestInstance {
    const nodes = root.findAll(n => n.props && n.props.testID === testID && typeof n.props.onPress === 'function');
    expect(nodes.length).toBeGreaterThanOrEqual(1);
    return nodes[0];
}

const switchChecked = (root: TestRenderer.ReactTestInstance, testID: string) => root.findAll(n => n.props && n.props.testID === testID && n.props.accessibilityState != null)[0]!.props.accessibilityState.checked;

async function flush() {
    await act(async () => {
        for (let i = 0; i < 6; i++) {
            await Promise.resolve();
        }
    });
}

async function render() {
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(<SmartSortRulesScreen />);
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

/** 当前可见的那张（菜单每轮渲染都会推一份 props，取最后一份）。 */
const visibleSheet = () => sheetProps.filter(props => props.visible).at(-1)!;

beforeEach(() => {
    jest.clearAllMocks();
    sheetProps.length = 0;
    headerOverrides.length = 0;
    mockSetEnabled.mockResolvedValue(undefined);
    mockSetEnabledBatch.mockResolvedValue(undefined);
});

describe('SmartSortRulesScreen 列表与行菜单', () => {
    it('空态显示空提示；「新建」在顶栏动作位（与页面同底色）、没有「管理」按钮；导入/导出/恢复默认收进顶栏菜单；新建跳编辑器', async () => {
        mockListRules.mockResolvedValue([]);
        const renderer = await render();

        expect(has(renderer.root, 'smart-sort-rules-state')).toBe(true);
        // 「管理」按钮退役（长按行进多选）、独立「更多」按钮退役（收进顶栏菜单）；headerAction 行不再渲染。
        expect(has(renderer.root, 'smart-sort-manage')).toBe(false);
        expect(has(renderer.root, 'smart-sort-more')).toBe(false);
        expect(has(renderer.root, 'smart-sort-rules-header-action')).toBe(false);
        const override = headerOverrides.at(-1)!;
        expect(override.blendWithPage).toBe(true);
        expect(override.showMenu).toBe(true);
        expect(override.action).toMatchObject({props: {testID: 'smart-sort-new'}});

        await act(async () => {
            (override.action as React.ReactElement<{onPress: () => void}>).props.onPress();
        });
        expect(mockNavigate).toHaveBeenCalledWith('SmartSortRuleEditor', {});

        // 导入 / 导出 / 恢复默认从顶栏菜单（override.onMenu）打开。
        await act(async () => {
            (override.onMenu as () => void)();
        });
        await flush();
        const more = visibleSheet()!;
        expect(more.items.map(item => item.action)).toEqual(['import', 'export', 'reset']);
        expect(more.items.map(item => item.line)).toEqual(['import', 'export', 'restore']);
    });

    it('内置规则的行菜单没有删除；自建规则有删除；选「编辑」跳编辑器', async () => {
        mockListRules.mockResolvedValue([rule('builtin-chapter', {name: '章节'}), rule('rule-mine', {name: '我的'})]);
        const renderer = await render();

        await press(renderer.root, 'smart-sort-rule-menu-builtin-chapter');
        const builtinSheet = visibleSheet()!;
        expect(builtinSheet.items.some(item => item.action === 'delete')).toBe(false);
        expect(builtinSheet.items.find(item => item.action === 'edit')?.line).toBe('edit');

        await press(renderer.root, 'smart-sort-rule-menu-rule-mine');
        const mineSheet = visibleSheet()!;
        expect(mineSheet.items.find(item => item.action === 'delete')).toMatchObject({danger: true, line: 'trash'});

        await act(async () => {
            mineSheet.onSelect('edit');
        });
        expect(mockNavigate).toHaveBeenCalledWith('SmartSortRuleEditor', {ruleId: 'rule-mine'});
    });

    it('行内小字带内置前缀；点行跳编辑器', async () => {
        mockListRules.mockResolvedValue([rule('builtin-chapter', {name: '章节', description: '第X章'})]);
        const renderer = await render();

        const row = renderer.root.findAll(n => n.props && n.props.testID === 'smart-sort-rule-builtin-chapter')[0]!;
        expect(row.props.subtitle).toBe(`${coreT({key: 'ui.smart_sort.builtin_prefix'})}第X章`);
        await press(renderer.root, 'smart-sort-rule-builtin-chapter');
        expect(mockNavigate).toHaveBeenCalledWith('SmartSortRuleEditor', {ruleId: 'builtin-chapter'});
    });
});

describe('SmartSortRulesScreen 开关与批量', () => {
    it('开关失败回滚并提示', async () => {
        mockListRules.mockResolvedValue([rule('rule-mine')]);
        // 写入挂在手上：先看乐观翻转，再让它失败看回滚。
        let rejectWrite: (error: Error) => void = () => undefined;
        mockSetEnabled.mockReturnValue(new Promise<undefined>((_resolve, reject) => { rejectWrite = reject; }));
        const renderer = await render();

        expect(switchChecked(renderer.root, 'smart-sort-rule-switch-rule-mine')).toBe(true);
        await act(async () => {
            tappable(renderer.root, 'smart-sort-rule-switch-rule-mine').props.onPress();
        });
        expect(switchChecked(renderer.root, 'smart-sort-rule-switch-rule-mine')).toBe(false);
        expect(mockSetEnabled).toHaveBeenCalledWith('rule-mine', false);
        await act(async () => {
            rejectWrite(new Error('db locked'));
        });
        await flush();

        expect(switchChecked(renderer.root, 'smart-sort-rule-switch-rule-mine')).toBe(true);
        expect(mockShowToast).toHaveBeenCalledTimes(1);
        expect(mockShowToast.mock.calls[0]![0]).toContain(coreT({key: 'ui.common.op_failed'}));
        expect(mockShowToast.mock.calls[0]![0]).toContain('db locked');
    });

    it('长按行进入多选：顶栏标题换已选计数、动作位换批量动作组（含全选，「启用 / 禁用」收进「更多」）；各调一次 setEnabledBatch', async () => {
        mockListRules.mockResolvedValue([rule('rule-a'), rule('rule-b')]);
        const renderer = await render();

        // 长按一行进入多选并勾上按中的行（「管理」按钮已退役）。
        await act(async () => {
            tappable(renderer.root, 'smart-sort-rule-rule-a').props.onLongPress();
        });
        await flush();
        expect(has(renderer.root, 'smart-sort-rules-header-action')).toBe(false);
        // 多选态：标题换成「已选 1 项」、返回键退出多选、顶栏菜单收起、动作位换成批量动作组（「新建」让位）。
        expect(headerOverrides.at(-1)?.title).toBe('已选 1 项');
        expect(typeof headerOverrides.at(-1)?.onBack).toBe('function');
        expect(headerOverrides.at(-1)?.showMenu).toBe(false);
        expect((headerOverrides.at(-1)?.action as BatchActionsElement).props).toMatchObject({testID: 'smart-sort-batch-actions', selectedCount: 1});

        // 批量态点行即勾选：长按已勾上 rule-a，再点 rule-b 行把第二行勾上。
        await press(renderer.root, 'smart-sort-rule-rule-b');
        await flush();
        expect(renderer.root.findAll(n => n.props && n.props.testID === 'smart-sort-rule-rule-b-check' && n.props.status != null)[0]!.props.status).toBe('checked');

        const actions = (headerOverrides.at(-1)?.action as BatchActionsElement).props;
        // 两行全勾：计数 2、呈已全选态、全选入口在。
        expect(actions.selectedCount).toBe(2);
        expect(actions.allSelected).toBe(true);
        expect(typeof actions.onSelectAll).toBe('function');
        // 「启用 / 禁用」收进「更多」浮窗菜单（more）。
        expect(actions.more?.map(item => item.label)).toEqual([coreT({key: 'ui.common.enable'}), coreT({key: 'ui.common.disable'})]);

        await act(async () => {
            actions.more![0]!.onPress();
        });
        await act(async () => {
            actions.more![1]!.onPress();
        });
        expect(mockSetEnabledBatch).toHaveBeenCalledTimes(2);
        expect(mockSetEnabledBatch).toHaveBeenNthCalledWith(1, ['rule-a', 'rule-b'], true);
        expect(mockSetEnabledBatch).toHaveBeenNthCalledWith(2, ['rule-a', 'rule-b'], false);
    });
});
