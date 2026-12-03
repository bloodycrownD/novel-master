/**
 * 设置·技能管理页（ui 组件层版）行为测试：
 * 全局 / 项目页签切换与项目分组、空态新建入口、批量态进出、失效技能行的 error 徽标。
 * 行组件（ListRow / Tabs / BatchBar）不 mock，断言走 testID 与行组件的 props。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import type {SkillListItem} from '@novel-master/core/skills';
import {coreT} from '@/i18n/core';

const mockListSkills = jest.fn();
const mockListProjects = jest.fn();

/** listSkills 返回的是 Outcome（不是 Result）：成功分支带 kind: 'completed'。 */
const completed = <T,>(value: T) => ({kind: 'completed' as const, value});

jest.mock('@/lib/service/services', () => ({
    Services: {get: () => ({skills: {projects: {list: (...args: unknown[]) => mockListProjects(...args)}, service: () => ({listSkills: (...args: unknown[]) => mockListSkills(...args), deleteSkill: jest.fn()})}})},
}));

const TOKENS = {background: '#fff', surface: '#f8f8f8', surfaceElevated: '#fff', text: '#111', textSecondary: '#666', textTertiary: '#999', border: '#ddd', borderLight: '#eee', primary: '#007aff', danger: '#f00', alwaysWhite: '#fff', radiusFull: 999, menuCornerRadius: 12, tabBarBackground: '#fff', surfaceVariant: '#eee', primaryContainer: '#dde8ff', onPrimaryContainer: '#123', errorContainer: '#fdd', onErrorContainer: '#900', onSurfaceVariant: '#345'};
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

// SettingsPage 读底部安全区给滚动留白；测试里没有 SafeAreaProvider，给固定 insets。
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

const newSkillModalProps: {visible: boolean; domain: string}[] = [];
jest.mock('@/components/skills/NewSkillModal', () => ({
    NewSkillModal: (props: {visible: boolean; domain: string}) => {
        newSkillModalProps[0] = props;
        return null;
    },
}));
jest.mock('@/components/skills/SkillInfoEditModal', () => ({SkillInfoEditModal: () => null}));

import {SkillsSettingsScreen} from '@/screens/stack/SkillsSettingsScreen';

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

/** 带 accessibilityLabel 的图标按钮（BatchBar 里的取消没有 testID）。 */
function pressByLabel(root: TestRenderer.ReactTestInstance, label: string) {
    const nodes = root.findAll(n => n.props && n.props.accessibilityLabel === label && typeof n.props.onPress === 'function');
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

beforeEach(() => {
    jest.clearAllMocks();
    newSkillModalProps.length = 0;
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
        expect(rowProps(renderer.root, 'skills-settings-row-outline').badge).toBe(coreT({key: 'ui.skills.overridden_tag'}));
        expect(rowProps(renderer.root, 'skills-settings-row-outline').badgeTone).toBe('neutral');

        await press(renderer.root, 'skills-settings-tab-project');

        expect(has(renderer.root, 'skills-settings-group-小说甲')).toBe(true);
        // 没有技能的项目不出分组卡
        expect(has(renderer.root, 'skills-settings-group-随笔乙')).toBe(false);
        expect(has(renderer.root, 'skills-settings-row-polish')).toBe(false);
        expect(rowProps(renderer.root, 'skills-settings-row-outline').help).toContain('项目内大纲');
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

    it('进入批量态出现 BatchBar、顶部按钮行消失；退出后恢复', async () => {
        mockListSkills.mockResolvedValue(completed([skill('polish')]));
        const renderer = await render();

        expect(has(renderer.root, 'skills-settings-new')).toBe(true);
        await press(renderer.root, 'skills-settings-manage');

        expect(has(renderer.root, 'skills-settings-header-action')).toBe(false);
        // BatchBar 下的批量提示小字
        const batchHint = coreT({key: 'ui.skills.select_delete_title'});
        expect(renderer.root.findAll(n => n.type === 'Text' && (n.children ?? []).includes(batchHint)).length).toBeGreaterThan(0);
        // 行尾的「更多」按钮让位给勾选框
        expect(has(renderer.root, 'skills-settings-menu-polish')).toBe(false);
        expect(has(renderer.root, 'skills-settings-row-polish-check')).toBe(true);

        await act(async () => {
            pressByLabel(renderer.root, coreT({key: 'ui.common.cancel'})).props.onPress();
        });

        expect(has(renderer.root, 'skills-settings-header-action')).toBe(true);
        expect(has(renderer.root, 'skills-settings-menu-polish')).toBe(true);
    });

    it('失效技能行带 error 徽标；同时被覆盖时徽标只放失效、被覆盖文案进小字', async () => {
        mockListProjects.mockResolvedValue([{id: 'p1', name: '小说甲'}]);
        mockListSkills.mockImplementation(async (scope: unknown) => (scope === 'global' ? completed([skill('broken', {valid: false})]) : completed([skill('broken')])));
        const renderer = await render();

        const row = rowProps(renderer.root, 'skills-settings-row-broken');
        expect(row.badgeTone).toBe('error');
        expect(row.badge).toContain(coreT({key: 'ui.skills.invalid_default_reason'}));
        expect(row.help).toContain(coreT({key: 'ui.skills.overridden_tag'}));
    });
});
