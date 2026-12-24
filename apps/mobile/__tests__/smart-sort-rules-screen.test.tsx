/**
 * 智能排序规则列表页（ui 组件层版）行为测试：批量启用 / 禁用、内置规则行菜单没有删除、
 * 行内开关失败回滚并提示。多选入口是长按行（「管理」按钮已退役）；多选态顶栏标题换成
 * 「已选 N 项」、返回键退出、动作位是全选开关，操作收进底部操作胶囊（删除 / 启用 / 停用
 * 三颗直接摆，不收「更多」），「新建」在顶栏动作位、恢复默认收进顶栏菜单（导入/导出
 * 已随「智能排序改自增主键」整改退役）。
 * 行组件（ListCard / PreferenceSwitch）不 mock；行菜单走真实 PopoverMenu（openPopoverMenu
 * 驱动），顶栏库级菜单在裸渲染里没有 AppHeader 宿主，断言 override.menuIcon 上的 items；
 * 顶栏覆盖读 headerOverrides，胶囊操作项直接读 BatchActionCapsule 渲染出的 Pressable props。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Text} from 'react-native';
import type {SmartSortRule} from '@novel-master/core/model/smart-sort-rule';
import {Result} from '@novel-master/core/common';
import {coreT} from '@/lib/utils/i18n/core';
import {lightTheme} from '../src/ui/theme/tokens';
import {openPopoverMenu, popoverItemLabels, pressPopoverItem} from './helpers/ui-test-utils';
import {fakeServices, resetFakeServices} from '../test-utils/fake-services';

const mockQueryByParams = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockSetEnabledByParams = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockDeleteByParams = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockReorderByIds = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockResetDefaults = jest.fn<(...args: unknown[]) => Promise<unknown>>();

// 确认弹窗桥替身：本套件只断言「删除入口弹了确认」，不点确认（回填取消侧即可）。
const mockAppConfirm = jest.fn<(...args: unknown[]) => Promise<unknown>>();
jest.mock('@/lib/app-confirm', () => ({AppConfirm: {confirm: (...args: unknown[]) => mockAppConfirm(...args)}}));

// 屏幕已切 registry 取件（Container.get('smartSortRule')）：测试按槽给替身（spec §10.1），
// 槽在 beforeEach 里 resetFakeServices 清场后重填，用例之间不串槽。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

const TOKENS = {background: '#fff', surface: '#f8f8f8', surfaceElevated: '#fff', text: '#111', textSecondary: '#666', textTertiary: '#999', border: '#ddd', borderLight: '#eee', primary: '#007aff', danger: '#f00', alwaysWhite: '#fff', radiusFull: 999, menuCornerRadius: 12, tabBarBackground: '#fff'};
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));

const mockShowToast = jest.fn();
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
jest.mock('@/components/context/HeaderContext', () => ({
    useStackOverrideSetter: () => (override: Record<string, unknown> | undefined) => headerOverrides.push(override),
}));
jest.mock('@/lib/hooks/common/useBatchBackExit', () => ({useBatchBackExit: jest.fn()}));

// SettingsPage 读底部安全区给滚动留白；测试里没有 SafeAreaProvider，给固定 insets。
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual<Record<string, unknown>>('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

// 行菜单与顶栏库级菜单已统一到 PopoverMenu（真实组件渲染）。

/** 底部胶囊（BatchActionCapsule）里的操作项节点；置灰项被卸掉 onPress，按需选带 onPress 的节点。 */
function capsuleNode(root: TestRenderer.ReactTestInstance, testID: string): TestRenderer.ReactTestInstance {
    const nodes = root.findAll(n => n.props && n.props.testID === testID);
    expect(nodes.length).toBeGreaterThanOrEqual(1);
    return nodes[0];
}

const capsuleItem = (root: TestRenderer.ReactTestInstance, testID: string) => root.findAll(n => n.props && n.props.testID === testID && typeof n.props.onPress === 'function')[0]!;

import {SmartSortRulesScreen} from '@/screens/smart-sort/SmartSortRulesScreen';

const rule = (id: number, patch: Partial<SmartSortRule> = {}) => ({id, name: `规则${id}`, pattern: '(\\d+)', flags: '', captureKind: 'smart', description: '', enabled: true, sortOrder: 0, builtin: false, createdAtMs: 0, updatedAtMs: 0, ...patch}) as SmartSortRule;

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

beforeEach(() => {
    jest.clearAllMocks();
    resetFakeServices();
    fakeServices('smartSortRule', {
        queryByParams: (...args: unknown[]) => mockQueryByParams(...args),
        setEnabledByParams: (...args: unknown[]) => mockSetEnabledByParams(...args),
        deleteByParams: (...args: unknown[]) => mockDeleteByParams(...args),
        reorderByIds: (...args: unknown[]) => mockReorderByIds(...args),
        resetDefaults: (...args: unknown[]) => mockResetDefaults(...args),
    });
    headerOverrides.length = 0;
    mockAppConfirm.mockResolvedValue(null);
    mockSetEnabledByParams.mockResolvedValue(Result.ok(undefined));
});

describe('SmartSortRulesScreen 列表与行菜单', () => {
    it('空态显示空提示；「新建」在顶栏动作位（与页面同底色）、没有「管理」按钮；恢复默认收进顶栏菜单；新建跳编辑器', async () => {
        mockQueryByParams.mockResolvedValue(Result.ok([]));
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

        // 恢复默认收进顶栏菜单（导入/导出已随自增主键整改退役）：override.menuIcon 是锚在顶栏
        // 按钮上的 PopoverMenu，onMenu 负责打开；裸渲染里没有 AppHeader 宿主，直接断言它携带的 items。
        const more = (headerOverrides.at(-1)!.menuIcon as React.ReactElement<{items: ReadonlyArray<{label: string; line: string; onPress: () => void}>}>).props.items;
        expect(more.map(item => item.label)).toEqual([coreT({key: 'ui.common.reset_default'})]);
        expect(more.map(item => item.line)).toEqual(['restore']);
    });

    it('内置规则的行菜单没有删除；自建规则有删除（danger 色 trash 图标）；选「编辑」跳编辑器', async () => {
        mockQueryByParams.mockResolvedValue(Result.ok([rule(1, {name: '章节', builtin: true}), rule(2, {name: '我的'})]));
        const renderer = await render();

        const builtinCard = await openPopoverMenu(renderer.root, 'smart-sort-rule-menu-1', 'smart-sort-rule-menu-content-1');
        expect(popoverItemLabels(builtinCard)).toEqual([coreT({key: 'ui.common.edit'}), coreT({key: 'ui.common.move_top'}), coreT({key: 'ui.common.move_up'}), coreT({key: 'ui.common.move_down'}), coreT({key: 'ui.common.move_bottom'})]);

        const mineCard = await openPopoverMenu(renderer.root, 'smart-sort-rule-menu-2', 'smart-sort-rule-menu-content-2');
        const deleteItem = mineCard.findAll(node => node.props.accessibilityLabel === coreT({key: 'ui.common.delete'}) && typeof node.props.onPress === 'function').at(-1)!;
        // 危险项：文字取 danger 色（unistyles 样式表解析后的单对象样式）、图标是 trash。
        const deleteLabel = deleteItem.findAll(node => node.type === Text)[0]!;
        expect(deleteLabel.props.style.color).toBe(lightTheme.danger);
        expect(deleteItem.findAll(node => node.props.name === 'trash').length).toBeGreaterThan(0);

        await act(async () => {
            pressPopoverItem(mineCard, coreT({key: 'ui.common.edit'}));
        });
        expect(mockNavigate).toHaveBeenCalledWith('SmartSortRuleEditor', {id: 2});
    });

    it('行内小字带内置前缀；点行跳编辑器', async () => {
        mockQueryByParams.mockResolvedValue(Result.ok([rule(1, {name: '章节', description: '第X章', builtin: true})]));
        const renderer = await render();

        const row = renderer.root.findAll(n => n.props && n.props.testID === 'smart-sort-rule-1')[0]!;
        expect(row.props.subtitle).toBe(`${coreT({key: 'ui.smart_sort.builtin_prefix'})}第X章`);
        await press(renderer.root, 'smart-sort-rule-1');
        expect(mockNavigate).toHaveBeenCalledWith('SmartSortRuleEditor', {id: 1});
    });
});

describe('SmartSortRulesScreen 开关与批量', () => {
    it('开关失败回滚并提示', async () => {
        mockQueryByParams.mockResolvedValue(Result.ok([rule(2)]));
        // 写入挂在手上：先看乐观翻转，再让它失败看回滚。
        let rejectWrite: (error: Error) => void = () => undefined;
        mockSetEnabledByParams.mockReturnValue(new Promise<undefined>((_resolve, reject) => { rejectWrite = reject; }));
        const renderer = await render();

        expect(switchChecked(renderer.root, 'smart-sort-rule-switch-2')).toBe(true);
        await act(async () => {
            tappable(renderer.root, 'smart-sort-rule-switch-2').props.onPress();
        });
        expect(switchChecked(renderer.root, 'smart-sort-rule-switch-2')).toBe(false);
        expect(mockSetEnabledByParams).toHaveBeenCalledWith({ids: [2], enabled: false});
        await act(async () => {
            rejectWrite(new Error('db locked'));
        });
        await flush();

        expect(switchChecked(renderer.root, 'smart-sort-rule-switch-2')).toBe(true);
        expect(mockShowToast).toHaveBeenCalledTimes(1);
        expect(mockShowToast.mock.calls[0]![0]).toContain(coreT({key: 'ui.common.op_failed'}));
        expect(mockShowToast.mock.calls[0]![0]).toContain('db locked');
    });

    it('长按行进入多选：顶栏标题换已选计数、返回键退出、动作位换全选开关；底部胶囊直接摆删除 / 启用 / 停用三颗', async () => {
        mockQueryByParams.mockResolvedValue(Result.ok([rule(1), rule(2)]));
        const renderer = await render();

        // 长按一行进入多选并勾上按中的行（「管理」按钮已退役）。
        await act(async () => {
            tappable(renderer.root, 'smart-sort-rule-1').props.onLongPress();
        });
        await flush();
        expect(has(renderer.root, 'smart-sort-rules-header-action')).toBe(false);
        // 多选态：标题换成「已选 1 项」、返回键退出多选、顶栏菜单收起、动作位是全选开关（「新建」让位）。
        const batching = headerOverrides.at(-1)!;
        expect(batching.title).toBe(coreT({key: 'ui.common.selected_count', params: {count: '1'}}));
        expect(typeof batching.onBack).toBe('function');
        expect(batching.showMenu).toBeUndefined();
        expect(batching.action).toMatchObject({props: {testID: 'smart-sort-batch-select-all'}});

        // 批量态点行即勾选：长按已勾上第 1 行，再点第 2 行把第二行勾上。
        await press(renderer.root, 'smart-sort-rule-2');
        await flush();
        expect(renderer.root.findAll(n => n.props && n.props.testID === 'smart-sort-rule-2-check' && n.props.status != null)[0]!.props.status).toBe('checked');

        // 底部胶囊三颗操作项，accessibilityLabel 是对应文案；勾着两行，全部可点。
        const deleteItem = capsuleItem(renderer.root, 'smart-sort-batch-delete');
        const enableItem = capsuleItem(renderer.root, 'smart-sort-batch-enable');
        const disableItem = capsuleItem(renderer.root, 'smart-sort-batch-disable');
        expect(deleteItem.props.accessibilityLabel).toBe(coreT({key: 'ui.common.delete'}));
        expect(enableItem.props.accessibilityLabel).toBe(coreT({key: 'ui.common.enable'}));
        expect(disableItem.props.accessibilityLabel).toBe(coreT({key: 'ui.common.disable'}));
        expect(enableItem.props.accessibilityState).toEqual({disabled: false});

        // 启用 / 停用各调一次 setEnabledByParams（传当前勾选集）。
        await act(async () => {
            enableItem.props.onPress();
        });
        await act(async () => {
            disableItem.props.onPress();
        });
        expect(mockSetEnabledByParams).toHaveBeenCalledTimes(2);
        expect(mockSetEnabledByParams).toHaveBeenNthCalledWith(1, {ids: [1, 2], enabled: true});
        expect(mockSetEnabledByParams).toHaveBeenNthCalledWith(2, {ids: [1, 2], enabled: false});

        // 删除走确认弹窗（非内置规则不被拦截）。
        await act(async () => {
            deleteItem.props.onPress();
        });
        expect(mockAppConfirm).toHaveBeenCalledWith(expect.objectContaining({title: coreT({key: 'ui.smart_sort.delete_title'}), message: expect.any(String)}));

        // 逐个取消勾选：没选中时三颗全置灰（卸掉 onPress，不能只靠调用方自觉）。
        await press(renderer.root, 'smart-sort-rule-1');
        await press(renderer.root, 'smart-sort-rule-2');
        await flush();
        expect(capsuleNode(renderer.root, 'smart-sort-batch-delete').props.accessibilityState).toEqual({disabled: true});
        expect(capsuleNode(renderer.root, 'smart-sort-batch-enable').props.onPress).toBeUndefined();
        expect(capsuleNode(renderer.root, 'smart-sort-batch-disable').props.onPress).toBeUndefined();

        // 退出多选走顶栏返回键：标题让位、顶栏菜单与「新建」回来、胶囊收起。
        await act(async () => {
            (headerOverrides.at(-1)!.onBack as () => void)();
        });
        await flush();
        expect(headerOverrides.at(-1)?.title).toBeUndefined();
        expect(headerOverrides.at(-1)?.showMenu).toBe(true);
        expect(headerOverrides.at(-1)?.action).toMatchObject({props: {testID: 'smart-sort-new'}});
        expect(has(renderer.root, 'smart-sort-batch-capsule')).toBe(false);
    });
});