/**
 * 智能排序规则编辑屏行为测试（dtcli/B-1 mobile 侧 + mobile/G-2 渲染链路）：
 * 1. 测试结果区语义「结果只属于上次点击『测试』时的输入快照」——改正则
 *    （正则行输入框提交）或换捕获数字档位（选择器 onPick）后，
 *    旧结果清空、结果区回 idle 占位文案（与 changeTestText 同范式）。
 * 2. 高亮渲染走 core 单源 SmartSortParts.highlightSegments：匹配段以 primary
 *    色嵌套 Text 渲染（切分算法本身由 core 单测覆盖，此处只锁渲染链路）。
 * 3. 编辑态「改了就存」（2026-12-04 去保存按钮）：每行弹窗确认即整份
 *    updateRule 落盘（校验失败 toast 原因、不回列表）；新建态才有底部「创建」。
 *
 * 页面用 ui/preference-row 的行拼成，行组件不 mock；输入框弹窗与选择弹层只记 props。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import type {SmartSortRule} from '@novel-master/core/model/smart-sort-rule';
import {Result} from '@novel-master/core/common';
import {lightTheme} from '@/ui/theme/tokens';
import {SmartSortRuleService} from '@/lib/service/smart-sort-rule/impl/smart-sort-rule.service';
import {fakeServices} from '../test-utils/fake-services';

const mockListRules = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockCreateRule = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockUpdateRule = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockGoBack = jest.fn();

const mockRuleService = {
    listRules: mockListRules,
    createRule: mockCreateRule,
    updateRule: mockUpdateRule,
};

const mockRouteParams: {ruleId?: string} = {};

const TOKENS = {text: '#111', textSecondary: '#666', textTertiary: '#999', bgSecondary: '#f5f5f5', border: '#ddd', borderLight: '#eee', primary: '#007aff', danger: '#ff3b30', alwaysWhite: '#fff', radiusFull: 999, menuCornerRadius: 12};

jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));

const mockShowToast = jest.fn();

jest.mock('@/lib/errors/toast-message', () => {
    const legacy = {
    toastMessage: (_title: string, err: unknown) => String(err),
    };
    return {...legacy, ToastMessage: {toast: legacy.toastMessage}};
});

// 行组件（ui/）的提示通道：与页面共用同一个 mock。
jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));

// SettingsPage 读底部安全区给滚动留白；测试里没有 SafeAreaProvider，给固定 insets。
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual<Record<string, unknown>>('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

// 屏幕已切 registry 取件（Container.get('smartSortRule')）：测试按槽给替身（spec §10.1）。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

// validateDraft / matchPattern 用核心真源替身（R5 后是服务行成员，界面直引已改道）：
// SmartSortParts 经公开服务路径、SmartSortPatternScanner 内部零件 dist 直引（manual-compaction.test
// 先例）——rule CRUD 仍走 mock，匹配/校验断言钉住真实正则行为。
const {SmartSortPatternScanner} = require('../../../packages/core/dist/internal/domain/component/smart-sort-rule/smart-sort-pattern.scanner.js') as {SmartSortPatternScanner: {match: (pattern: string, flags: string, text: string, captureKind?: 'smart' | 'fixed') => unknown}};
// 对象装配后服务无构造参数：coreSmartSortRule/yamlDocumentManager 拆槽（matchPattern
// 真源替身经 SmartSortPatternScanner 零件 dist 直引），smartSortParts 核心行自取真件（高亮/校验
// 断言仍钉真实正则行为）；原出口单例 SmartSortParts 引用随退役删除。
fakeServices('coreSmartSortRule', {matchPattern: (params: {pattern: string; flags: string; text: string; captureKind?: 'smart' | 'fixed'}) => SmartSortPatternScanner.match(params.pattern, params.flags, params.text, params.captureKind)} as never);
fakeServices('yamlDocumentManager', {} as never);
const realDraftChecks = new SmartSortRuleService();
fakeServices('smartSortRule', {rule: mockRuleService, validateDraft: (...args: Parameters<SmartSortRuleService['validateDraft']>) => realDraftChecks.validateDraft(...args), matchPattern: (params: Parameters<SmartSortRuleService['matchPattern']>[0]) => realDraftChecks.matchPattern(params)});

// navigation 身份须稳定（生产中为同一 navigation prop）：load 以它为依赖，
// 若每次渲染新建对象会让加载 effect 无限重跑。
const mockNavigation = {
    goBack: mockGoBack,
    addListener: jest.fn(() => () => undefined),
    removeListener: jest.fn(),
};

jest.mock('@react-navigation/native', () => ({
    useNavigation: () => mockNavigation,
    useRoute: () => ({params: mockRouteParams}),
    useIsFocused: () => true,
    // 头部 override 的聚焦副作用与表单行为无关，测试内不触发。
    useFocusEffect: () => undefined,
}));

jest.mock('@/components/context/HeaderContext', () => ({
    useHeaderContext: () => ({setStackOverride: jest.fn()}),
    useStackOverrideSetter: () => jest.fn(),
}));

jest.mock('@/ui/icons/TabIcons', () => ({
    HelpIcon: () => null,
}));

// 文本输入弹窗只留提交入口：测试按 testID 找到后直接调 onSubmit。
jest.mock('@/ui/dialog/TextInputDialog', () => {
    const mockReact = require('react');
    return {
        TextInputDialog: (props: {testID?: string; onSubmit: (value: string) => void}) => mockReact.createElement('View', {testID: props.testID, onSubmit: props.onSubmit}),
    };
});

// PickerListModal 只记 props：测试经 onPick 直接模拟选中档位。
const pickerProps: {
    onPick: (item: {value: string; label: string}) => void;
}[] = [];

jest.mock('@/ui/dialog/PickerListModal', () => ({
    PickerListModal: (props: {onPick: (item: {value: string; label: string}) => void}) => {
        pickerProps[0] = props;
        return null;
    },
}));

// 居中选项弹窗（选项少的选择行走它）只记 items：测试直接按下某个选项。
const choiceProps: {items: {label: string; onPress: () => void}[]}[] = [];

jest.mock('@/ui/dialog/ChoiceDialog', () => ({
    ChoiceDialog: (props: {items: {label: string; onPress: () => void}[]}) => {
        choiceProps[0] = props;
        return null;
    },
}));

jest.mock('@/ui/dialog/ModalShell', () => ({
    ModalShell: () => null,
}));

import {SmartSortRuleEditorScreen} from '@/screens/smart-sort/SmartSortRuleEditorScreen';

const TEST_TEXT_PLACEHOLDER = '输入测试文本';
const IDLE_HINT = '点击「测试」查看匹配结果';

const SAVED_RULE: SmartSortRule = {ruleId: 'rule-1', name: '旧名', pattern: '第(\\d+)卷', flags: '', captureKind: 'smart', description: null, enabled: true, sortOrder: 0, createdAtMs: 0, updatedAtMs: 0};

function textContents(root: TestRenderer.ReactTestInstance): string[] {
    return root
        .findAll(node => (node.type as string) === 'Text')
        .map(node =>
            (node.children ?? [])
                .filter(child => typeof child === 'string')
                .join(''),
        )
        .filter(text => text.length > 0);
}

function hasText(root: TestRenderer.ReactTestInstance, substring: string) {
    return textContents(root).some(text => text.includes(substring));
}

/** 最外层带该 testID 且挂了 onPress / onSubmit 回调的节点。 */
function tappable(root: TestRenderer.ReactTestInstance, testID: string): TestRenderer.ReactTestInstance {
    const nodes = root.findAll(n => n.props && n.props.testID === testID && (typeof n.props.onPress === 'function' || typeof n.props.onSubmit === 'function'));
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

/** 点开某一行，在它的输入弹窗里填值并点「确定」。 */
async function submitRowInput(root: TestRenderer.ReactTestInstance, rowTestID: string, value: string) {
    await act(async () => {
        tappable(root, rowTestID).props.onPress();
    });
    await act(async () => {
        tappable(root, `${rowTestID}-dialog`).props.onSubmit(value);
    });
    await flush();
}

async function renderEditor() {
    let tree!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        tree = TestRenderer.create(<SmartSortRuleEditorScreen />);
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
    });
    return tree!;
}

/** 填正则 + 测试文本并点「测试」，返回结果已出的树。 */
async function renderWithMatchResult() {
    const tree = await renderEditor();
    await submitRowInput(tree.root, 'smart-sort-rule-regex', '第(\\d+)章');
    const testInput = tree.root.findByProps({placeholder: TEST_TEXT_PLACEHOLDER});
    expect(typeof testInput.props.onChangeText).toBe('function');
    await act(async () => {
        testInput.props.onChangeText('第1章 起点 第2章');
    });
    await act(async () => {
        tappable(tree.root, 'smart-sort-rule-test-run').props.onPress();
    });
    expect(hasText(tree.root, '共 2 处匹配')).toBe(true);
    return tree!;
}

describe('SmartSortRuleEditorScreen 测试结果区（dtcli/B-1 mobile 侧）', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        pickerProps.length = 0;
        mockRouteParams.ruleId = undefined;
        mockListRules.mockResolvedValue(Result.ok([]));
    });

    it('改正则后旧结果清空，结果区回 idle 占位文案', async () => {
        const tree = await renderWithMatchResult();

        await submitRowInput(tree.root, 'smart-sort-rule-regex', '第(\\d+)卷');
        expect(hasText(tree.root, IDLE_HINT)).toBe(true);
        expect(hasText(tree.root, '共 2 处匹配')).toBe(false);
    });

    it('换捕获数字档位后旧结果清空，结果区回 idle 占位文案', async () => {
        const tree = await renderWithMatchResult();

        expect(choiceProps[0]).toBeDefined();
        await act(async () => {
            choiceProps[0]!.items.find(item => item.label === '固定最小')!.onPress();
        });
        expect(hasText(tree.root, IDLE_HINT)).toBe(true);
        expect(hasText(tree.root, '共 2 处匹配')).toBe(false);
    });

    it('匹配段高亮经 core 单源切分渲染（primary 色嵌套 Text）', async () => {
        const tree = await renderWithMatchResult();

        // 匹配段「第1章」「第2章」以 primary 色渲染，普通段「 起点 」保持默认色。
        // exp/unistyles：色面已进 unistyles 样式表（jest 替身按注册主题解析），
        // 断言对齐主题 token 单源，不再盯旧种子色的字面量。
        for (const matched of ['第1章', '第2章']) {
            const seg = tree.root
                .findAll(
                    node =>
                        (node.type as string) === 'Text' &&
                        (node.children ?? []).includes(matched),
                )
                .find(node => node.props.style?.color === lightTheme.primary);
            expect(seg).toBeDefined();
        }
        expect(hasText(tree.root, '起点')).toBe(true);
    });
});

describe('SmartSortRuleEditorScreen 加载失败与提交校验（mobile/B-1 改写）', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        pickerProps.length = 0;
        mockRouteParams.ruleId = 'rule-1';
        mockListRules.mockResolvedValue(Result.err(new Error('boom')));
    });

    it('listRules 返回 err 时只 toast；编辑态提交被必填校验拦下（无草稿态、无「未保存的更改」）', async () => {
        const tree = await renderEditor();

        expect(mockListRules).toHaveBeenCalledTimes(1);
        // toastMessage mock 为 String(err)：「加载失败」标题拼错误串。
        expect(mockShowToast).toHaveBeenCalledWith('Error: boom', {kind: 'error'});
        // 无草稿基线机制：页面上不存在「未保存的更改」红字。
        expect(hasText(tree.root, '未保存的更改')).toBe(false);

        // 编辑态名称行提交（正则仍是空草稿）：被必填校验拦下，updateRule 不发，
        // 行组件 toast 设置失败原因（标题被 mock 折叠为 String(err)）。
        await submitRowInput(tree.root, 'smart-sort-rule-name', '新规则');
        expect(mockUpdateRule).not.toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenCalledWith(expect.any(String), {kind: 'error'});
        expect(hasText(tree.root, '未保存的更改')).toBe(false);
    });
});

describe('SmartSortRuleEditorScreen 编辑态逐字段提交', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        pickerProps.length = 0;
        mockRouteParams.ruleId = 'rule-1';
        mockListRules.mockResolvedValue(Result.ok([]));
        mockUpdateRule.mockResolvedValue(Result.ok(SAVED_RULE));
        mockCreateRule.mockResolvedValue(Result.ok(SAVED_RULE));
    });

    it('正则输入框拒绝编译不过的正则，草稿不变', async () => {
        const tree = await renderEditor();
        await act(async () => {
            tappable(tree.root, 'smart-sort-rule-regex').props.onPress();
        });
        const dialog = tappable(tree.root, 'smart-sort-rule-regex-dialog');
        expect(dialog.props.validate('第(章')).toContain('正则');
        expect(dialog.props.validate('/第(\\d+)章/i')).toBeUndefined();
    });

    it('编辑态逐字段提交：名称/正则行确认即按解析结果提交给 updateRule，不回列表', async () => {
        mockListRules.mockResolvedValue(Result.ok([SAVED_RULE]));
        const tree = await renderEditor();
        await submitRowInput(tree.root, 'smart-sort-rule-name', '章节');
        await submitRowInput(tree.root, 'smart-sort-rule-regex', '/第(\\d+)章/i');

        // 每行确认各触发一次整份 updateRule；第二次提交并入第一次的字段
        // （排队提交读当拍草稿镜像），正则按解析结果落 pattern/flags。
        expect(mockUpdateRule).toHaveBeenCalledTimes(2);
        expect(mockUpdateRule).toHaveBeenLastCalledWith('rule-1', expect.objectContaining({name: '章节', pattern: '第(\\d+)章', flags: 'i', captureKind: 'smart', enabled: true}));
        expect(mockCreateRule).not.toHaveBeenCalled();
        // 提交不再离开页面（旧保存语义的 goBack 已随保存按钮退役）。
        expect(mockGoBack).not.toHaveBeenCalled();
        void tree;
    });
});
