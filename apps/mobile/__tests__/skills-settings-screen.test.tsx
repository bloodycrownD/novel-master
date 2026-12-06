/**
 * 设置·技能管理页（ui 组件层版）行为测试：
 * 全局 / 项目页签切换与项目分组、空态新建入口、长按进入的批量态、失效技能行的 error 徽标。
 * 行组件（ListCard / Tabs）不 mock，断言走 testID 与行组件的 props / 徽标节点；多选态顶栏覆盖读
 * headerOverrides（动作位是 BatchMode 写的全选开关），底部胶囊直接读 BatchActionCapsule 的操作项 props。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import type {SkillListItem} from '@novel-master/core/skills';
import {Badge} from '@/ui/badge/Badge';
import {coreT} from '@/i18n/core';

const mockListSkills = jest.fn();
const mockListProjects = jest.fn();

// 确认弹窗桥替身：本套件只断言「删除入口弹了确认」，不点确认（回填取消侧即可）。
const mockAppConfirm = jest.fn();
jest.mock('@/lib/app-confirm', () => ({AppConfirm: {confirm: (...args: unknown[]) => mockAppConfirm(...args)}}));

/** listSkills 返回的是 Outcome（不是 Result）：成功分支带 kind: 'completed'。 */
const completed = <T,>(value: T) => ({kind: 'completed' as const, value});

jest.mock('@/lib/service/services', () => ({
    Services: {get: () => ({skills: {projects: {list: (...args: unknown[]) => mockListProjects(...args)}, service: () => ({listSkills: (...args: unknown[]) => mockListSkills(...args), deleteSkill: jest.fn()})}})},
}));

const TOKENS = {background: '#fff', surface: '#f8f8f8', surfaceElevated: '#fff', text: '#111', textSecondary: '#666', textTertiary: '#999', border: '#ddd', borderLight: '#eee', primary: '#007aff', danger: '#f00', alwaysWhite: '#fff', radiusFull: 999, menuCornerRadius: 12, tabBarBackground: '#fff', surfaceVariant: '#eee', primaryContainer: '#dde8ff', onPrimaryContainer: '#123', errorContainer: '#fdd', onErrorContainer: '#900', onSurfaceVariant: '#345'};
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));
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

// 顶栏覆盖：记下页面写出的覆盖内容供断言（blendWithPage / action）。
const headerOverrides: Array<Record<string, unknown> | undefined> = [];
jest.mock('@/lib/hooks/common/HeaderContext', () => ({
    useStackOverrideSetter: () => (override: Record<string, unknown> | undefined) => headerOverrides.push(override),
}));
jest.mock('@/lib/hooks/common/useBatchBackExit', () => ({useBatchBackExit: jest.fn()}));

// SettingsPage 读底部安全区给滚动留白；测试里没有 SafeAreaProvider，给固定 insets。
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

const newSkillModalProps: {visible: boolean; domain: string}[] = [];
jest.mock('@/lib/components/skills/NewSkillModal', () => ({
    NewSkillModal: (props: {visible: boolean; domain: string}) => {
        newSkillModalProps[0] = props;
        return null;
    },
}));
jest.mock('@/lib/components/skills/SkillInfoEditModal', () => ({SkillInfoEditModal: () => null}));

import {SkillsSettingsScreen} from '@/lib/screens/skills/SkillsSettingsScreen';

const skill = (name: string, patch: Partial<SkillListItem> = {}) => ({name, description: '', valid: true, ...patch}) as unknown as SkillListItem;

function has(root: TestRenderer.ReactTestInstance, testID: string) {
    return root.findAll(n => n.props && n.props.testID === testID).length > 0;
}

/** 最外层带该 testID 且挂了 onPress 回调的节点。 */
function tappable(root: TestRenderer.ReactTestInstance, testID: string): TestRenderer.ReactTestInstance {
    const nodes = root.findAll(n => n.props && n.props.testID === testID && typeof n.props.onPress === 'function');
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

async function render() {
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(<SkillsSettingsScreen />);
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

const rowProps = (root: TestRenderer.ReactTestInstance, testID: string) => root.findAll(n => n.props && n.props.testID === testID)[0]!.props;

/** 带该 testID 的行节点（ListCard 根 Pressable），供在行子树里找徽标。 */
const rowOf = (root: TestRenderer.ReactTestInstance, testID: string) => root.findAll(n => n.props && n.props.testID === testID)[0]!;

/** 行子树里的徽标节点（ListCard 的 badges 槽位）。 */
const badgesOf = (root: TestRenderer.ReactTestInstance, testID: string) => rowOf(root, testID).findAll(node => node.type === Badge);

beforeEach(() => {
    jest.clearAllMocks();
    newSkillModalProps.length = 0;
    headerOverrides.length = 0;
    mockAppConfirm.mockResolvedValue(null);
    mockListProjects.mockResolvedValue([]);
    mockListSkills.mockResolvedValue(completed([]));
});

describe('SkillsSettingsScreen 页签与分组', () => {
    it('默认全局页签只列全局技能；切到项目页签按项目名分组', async () => {
        mockListProjects.mockResolvedValue([{id: 'p1', name: '小说甲'}, {id: 'p2', name: '随笔乙'}]);
        mockListSkills.mockImplementation(async (scope: unknown) => {
            if (scope === 'global') {
                return completed([skill('outline'), skill('polish')]);
            }
            const projectId = (scope as {projectId: string}).projectId;
            return completed(projectId === 'p1' ? [skill('outline', {description: '项目内大纲'})] : []);
        });
        const renderer = await render();

        expect(has(renderer.root, 'skills-settings-tab-global')).toBe(true);
        expect(has(renderer.root, 'skills-settings-tab-project')).toBe(true);
        expect(has(renderer.root, 'skills-settings-row-outline')).toBe(true);
        expect(has(renderer.root, 'skills-settings-row-polish')).toBe(true);
        // 全局技能被项目副本覆盖：徽标是被覆盖文案（neutral 档）
        const outlineBadges = badgesOf(renderer.root, 'skills-settings-row-outline');
        expect(outlineBadges).toHaveLength(1);
        expect(outlineBadges[0]!.props.tone).toBe('neutral');
        expect(outlineBadges[0]!.props.children).toBe(coreT({key: 'ui.skills.overridden_tag'}));

        await press(renderer.root, 'skills-settings-tab-project');

        expect(has(renderer.root, 'skills-settings-group-小说甲')).toBe(true);
        // 没有技能的项目不出分组卡
        expect(has(renderer.root, 'skills-settings-group-随笔乙')).toBe(false);
        expect(has(renderer.root, 'skills-settings-row-polish')).toBe(false);
        expect(rowProps(renderer.root, 'skills-settings-row-outline').subtitle).toContain('项目内大纲');
    });

    it('点行进技能详情；行尾菜单按钮存在', async () => {
        mockListSkills.mockResolvedValue(completed([skill('polish')]));
        const renderer = await render();

        await press(renderer.root, 'skills-settings-row-polish');

        expect(mockNavigate).toHaveBeenCalledWith('SkillDetail', {domain: 'global', name: 'polish'});
        expect(has(renderer.root, 'skills-settings-menu-polish')).toBe(true);
    });
});

describe('SkillsSettingsScreen 空态与批量', () => {
    it('空态有「新建」文字按钮并打开 NewSkillModal', async () => {
        const renderer = await render();

        expect(has(renderer.root, 'skills-settings-state')).toBe(true);
        await press(renderer.root, 'skills-settings-state-action');

        expect(newSkillModalProps[0]!.visible).toBe(true);
        expect(newSkillModalProps[0]!.domain).toBe('global');
    });

    it('长按行进入批量态：顶栏标题换已选计数、返回键退出、动作位换全选开关、底部胶囊出删除；退出后恢复', async () => {
        mockListSkills.mockResolvedValue(completed([skill('polish')]));
        const renderer = await render();

        // 「新建」在顶栏动作位（与页面同底色）；「管理」按钮退役，长按行进入批量。
        expect(has(renderer.root, 'skills-settings-manage')).toBe(false);
        expect(headerOverrides.at(-1)?.blendWithPage).toBe(true);
        expect(headerOverrides.at(-1)?.action).toMatchObject({props: {testID: 'skills-settings-new'}});
        await act(async () => {
            tappable(renderer.root, 'skills-settings-row-polish').props.onLongPress();
        });

        // 多选态：标题换成「已选 1 项」、返回键退出多选、动作位是全选开关（「新建」让位）。
        expect(has(renderer.root, 'skills-settings-header-action')).toBe(false);
        expect(headerOverrides.at(-1)?.title).toBe(coreT({key: 'ui.common.selected_count', params: {count: '1'}}));
        expect(typeof headerOverrides.at(-1)?.onBack).toBe('function');
        expect(headerOverrides.at(-1)?.action).toMatchObject({props: {testID: 'skills-settings-batch-select-all'}});
        // 行尾的「更多」按钮让位给勾选框
        expect(has(renderer.root, 'skills-settings-menu-polish')).toBe(false);
        expect(has(renderer.root, 'skills-settings-row-polish-check')).toBe(true);
        // 底部胶囊只有删除一颗：勾着 1 行，可点，按下走确认弹窗。
        const deleteItem = renderer.root.findAll(n => n.props && n.props.testID === 'skills-settings-batch-delete' && typeof n.props.onPress === 'function')[0]!;
        expect(deleteItem.props.accessibilityLabel).toBe(coreT({key: 'ui.common.delete'}));
        expect(deleteItem.props.accessibilityState).toEqual({disabled: false});
        await act(async () => {
            deleteItem.props.onPress();
        });
        expect(mockAppConfirm).toHaveBeenCalledTimes(1);

        // 退出批量走顶栏返回键（override.onBack）。
        await act(async () => {
            (headerOverrides.at(-1)!.onBack as () => void)();
        });

        expect(headerOverrides.at(-1)?.title).toBeUndefined();
        expect(headerOverrides.at(-1)?.action).toMatchObject({props: {testID: 'skills-settings-new'}});
        expect(has(renderer.root, 'skills-settings-menu-polish')).toBe(true);
        expect(has(renderer.root, 'skills-settings-batch-capsule')).toBe(false);
    });

    it('失效技能行带 error 徽标；同时被覆盖时徽标只放失效、被覆盖文案进小字', async () => {
        mockListProjects.mockResolvedValue([{id: 'p1', name: '小说甲'}]);
        mockListSkills.mockImplementation(async (scope: unknown) => (scope === 'global' ? completed([skill('broken', {valid: false})]) : completed([skill('broken')])));
        const renderer = await render();

        const brokenBadges = badgesOf(renderer.root, 'skills-settings-row-broken');
        expect(brokenBadges).toHaveLength(1);
        expect(brokenBadges[0]!.props.tone).toBe('error');
        expect(String(brokenBadges[0]!.props.children)).toContain(coreT({key: 'ui.skills.invalid_default_reason'}));
        expect(rowProps(renderer.root, 'skills-settings-row-broken').subtitle).toContain(coreT({key: 'ui.skills.overridden_tag'}));
    });
});
