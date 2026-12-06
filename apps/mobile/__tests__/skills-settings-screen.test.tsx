/**
 * 设置·技能管理页（ui 组件层版）行为测试：
 * 全局 / 项目页签切换与项目分组、空态新建入口、长按进入的批量态、失效技能行的 error 徽标、
 * 页签行尾「?」说明弹窗、行菜单「查看」直达 SKILL.md、「编辑信息」统一表单的行为契约
 * （内置技能无名称框 / 名称校验 / 只提交变更字段 / 成功后 toast + 刷新 + 关弹窗）。
 * 行组件（ListCard / Tabs）不 mock，断言走 testID 与行组件的 props / 徽标节点；多选态顶栏覆盖读
 * headerOverrides（动作位是 BatchMode 写的全选开关），底部胶囊直接读 BatchActionCapsule 的操作项 props。
 * 浮窗菜单走真实 PopoverMenu（helpers/ui-test-utils 驱动）；「编辑信息」的统一表单 mock 捕获 props 断言。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import type {SkillListItem} from '@novel-master/core/skills';
import {SkillName} from '@novel-master/core/skills';
import {Badge} from '@/ui/badge/Badge';
import {coreT} from '@/i18n/core';
import {openPopoverMenu, popoverItemLabels, pressPopoverItem} from './helpers/ui-test-utils';

const mockListSkills = jest.fn();
const mockListProjects = jest.fn();
const mockUpdateSkillInfo = jest.fn();

// 确认弹窗桥替身：本套件只断言「删除入口弹了确认」与「说明弹窗是单按钮告知」，不点确认（回填取消侧即可）。
const mockAppConfirm = jest.fn();
jest.mock('@/lib/app-confirm', () => ({AppConfirm: {confirm: (...args: unknown[]) => mockAppConfirm(...args)}}));

/** listSkills 返回的是 Outcome（不是 Result）：成功分支带 kind: 'completed'。 */
const completed = <T,>(value: T) => ({kind: 'completed' as const, value});

jest.mock('@/lib/service/services', () => ({
    Services: {get: () => ({skills: {projects: {list: (...args: unknown[]) => mockListProjects(...args)}, service: () => ({listSkills: (...args: unknown[]) => mockListSkills(...args), deleteSkill: jest.fn(), updateSkillInfo: (...args: unknown[]) => mockUpdateSkillInfo(...args)})}})},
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

// 「编辑信息」统一表单（FormInputDialog）：捕获 props 断言字段 / 初始值 / 校验 / 提交契约。
type FormDialogProps = {visible: boolean; fields: {label: string}[]; initialValues?: string[]; validate?: (values: string[]) => {field: number; message: string} | undefined; onSubmit: (values: string[]) => void; onCancel: () => void};
const formDialogProps: FormDialogProps[] = [];
jest.mock('@/ui/dialog/FormInputDialog', () => ({
    FormInputDialog: (props: FormDialogProps) => {
        formDialogProps.push(props);
        return null;
    },
}));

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
    formDialogProps.length = 0;
    headerOverrides.length = 0;
    mockAppConfirm.mockResolvedValue(null);
    mockUpdateSkillInfo.mockResolvedValue(undefined);
    mockListProjects.mockResolvedValue([]);
    mockListSkills.mockResolvedValue(completed([]));
});

describe('SkillsSettingsScreen 页签与分组', () => {
    it('页签行在悬浮层里、不随内容滚动（topOverlay 承载，与模型管理页同款；分组容器里没有页签）', async () => {
        const renderer = await render();

        const overlay = renderer.root.findAll(n => n.props && n.props.testID === 'skills-settings-top-overlay');
        expect(overlay.length).toBeGreaterThan(0);
        expect(overlay[0]!.findAll(n => n.props && n.props.testID === 'skills-settings-tabs').length).toBeGreaterThan(0);
        const groups = renderer.root.findAll(n => n.props && n.props.testID === 'skills-settings-groups')[0]!;
        expect(groups.findAll(n => n.props && n.props.testID === 'skills-settings-tabs')).toHaveLength(0);
    });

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

        // 顶栏排法同 MCP 配置页：动作位是「新建」、菜单位是主题色「?」（新建在左、问号在右）；
        // 「管理」按钮退役，长按行进入批量。
        expect(has(renderer.root, 'skills-settings-manage')).toBe(false);
        expect(headerOverrides.at(-1)?.blendWithPage).toBe(true);
        expect(headerOverrides.at(-1)?.action).toMatchObject({props: {testID: 'skills-settings-new'}});
        expect(headerOverrides.at(-1)?.showMenu).toBe(true);
        expect(headerOverrides.at(-1)?.menuIcon).toBeTruthy();
        // 页签行里没有「?」。
        const tabRowNow = renderer.root.find(n => n.props && n.props.testID === 'skills-settings-tabs');
        expect(tabRowNow.findAll(n => n.props && n.props.testID === 'skills-settings-help')).toHaveLength(0);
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
        expect(headerOverrides.at(-1)?.showMenu).toBe(true);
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

/** 打开技能行的 ⋮ 浮窗菜单（真实 PopoverMenu），返回卡片节点。 */
async function openRowMenu(root: TestRenderer.ReactTestInstance, name: string) {
    return openPopoverMenu(root, `skills-settings-menu-${name}`, `skills-settings-menu-content-${name}`);
}

describe('SkillsSettingsScreen 页签说明与行菜单「查看」', () => {
    it('顶栏菜单位「?」弹单按钮说明弹窗：两条页签说明并入弹窗（先例：AppConfirm 省略 cancel）', async () => {
        const renderer = await render();

        await act(async () => {
            (headerOverrides.at(-1)!.onMenu as () => void)();
        });

        expect(mockAppConfirm).toHaveBeenCalledTimes(1);
        const request = mockAppConfirm.mock.calls[0]![0] as {title: string; message: string; cancel?: unknown; confirm: {label: string}};
        expect(request.title).toBe(coreT({key: 'ui.skills.help_title'}));
        expect(request.message).toContain(coreT({key: 'ui.skills.global_tab_hint_mobile'}));
        expect(request.message).toContain(coreT({key: 'ui.skills.project_tab_hint_mobile'}));
        expect(request.cancel).toBeUndefined();
        expect(request.confirm).toEqual({label: coreT({key: 'ui.common.understood'})});
    });

    it('行菜单顺序：查看 / 编辑信息 / 导出 ZIP / 删除', async () => {
        mockListSkills.mockResolvedValue(completed([skill('polish')]));
        const renderer = await render();

        const card = await openRowMenu(renderer.root, 'polish');

        expect(popoverItemLabels(card)).toEqual([coreT({key: 'ui.skills.view'}), coreT({key: 'ui.skills.edit_info'}), coreT({key: 'ui.skills.export_zip'}), coreT({key: 'ui.common.delete'})]);
    });

    it('「查看」直接打开该技能的 SKILL.md（FileEditor；路径经核心层 VfsRoots + SKILL_ENTRY_FILE）', async () => {
        mockListSkills.mockResolvedValue(completed([skill('polish')]));
        const renderer = await render();
        const card = await openRowMenu(renderer.root, 'polish');

        await act(async () => {
            pressPopoverItem(card, coreT({key: 'ui.skills.view'}));
        });

        expect(mockNavigate).toHaveBeenCalledWith('FileEditor', {path: '/meta/skills/polish/SKILL.md'});
    });

    it('失效技能的「查看」仍可点（正好要进去修 SKILL.md），编辑信息置灰', async () => {
        mockListSkills.mockResolvedValue(completed([skill('broken', {valid: false})]));
        const renderer = await render();
        const card = await openRowMenu(renderer.root, 'broken');

        const items = card.findAll(node => typeof node.props.onPress === 'function' && typeof node.props.accessibilityLabel === 'string');
        const view = items.find(node => node.props.accessibilityLabel === coreT({key: 'ui.skills.view'}));
        const edit = items.find(node => node.props.accessibilityLabel === coreT({key: 'ui.skills.edit_info'}));
        expect(view?.props.accessibilityState).toEqual({disabled: false});
        expect(edit?.props.accessibilityState).toEqual({disabled: true});
    });
});

describe('SkillsSettingsScreen 编辑信息（统一 FormInputDialog 契约）', () => {
    /** 打开某技能行的编辑信息表单，返回 FormInputDialog 捕获的最新 props。 */
    async function openEditInfo(root: TestRenderer.ReactTestInstance, name: string): Promise<FormDialogProps> {
        const card = await openRowMenu(root, name);
        await act(async () => {
            pressPopoverItem(card, coreT({key: 'ui.skills.edit_info'}));
        });
        await flush();
        expect(formDialogProps.length).toBeGreaterThan(0);
        return formDialogProps.at(-1)!;
    }

    it('非内置技能三个字段并带入当前值；内置技能（agent-config）无名称框', async () => {
        mockListSkills.mockResolvedValue(completed([skill('outline', {description: '旧描述', displayName: '大纲'})]));
        const renderer = await render();
        const props = await openEditInfo(renderer.root, 'outline');

        expect(props.visible).toBe(true);
        expect(props.fields.map(field => field.label)).toEqual([coreT({key: 'ui.skills.name_label_plain'}), coreT({key: 'ui.skills.display_name_label'}), coreT({key: 'ui.common.description'})]);
        expect(props.initialValues).toEqual(['outline', '大纲', '旧描述']);

        mockListSkills.mockResolvedValue(completed([skill('agent-config', {description: '内置描述'})]));
        const builtinRenderer = await render();
        const builtinProps = await openEditInfo(builtinRenderer.root, 'agent-config');

        expect(builtinProps.fields.map(field => field.label)).toEqual([coreT({key: 'ui.skills.display_name_label'}), coreT({key: 'ui.common.description'})]);
        expect(builtinProps.initialValues).toEqual(['', '内置描述']);
    });

    it('名称合法性沿 SkillName.validate 经 validate 回调报错（失败位 = 名称框下标）', async () => {
        mockListSkills.mockResolvedValue(completed([skill('outline')]));
        const renderer = await render();
        const {validate} = await openEditInfo(renderer.root, 'outline');

        expect(validate).toBeDefined();
        // 未改名 / 合法新名都不拦；非法名报在名称框（0 号字段）。
        expect(validate!(['outline', '', ''])).toBeUndefined();
        expect(validate!(['polished-name', '', ''])).toBeUndefined();
        const reason = SkillName.validate('Bad Name!');
        expect(validate!(['Bad Name!', '', ''])).toEqual({field: 0, message: coreT(reason)});
        // 内置技能没有名称框，校验直接放行。
        mockListSkills.mockResolvedValue(completed([skill('agent-config')]));
        const builtinRenderer = await render();
        const builtinProps = await openEditInfo(builtinRenderer.root, 'agent-config');
        expect(builtinProps.validate!(['随便什么', ''])).toBeUndefined();
    });

    it('只提交真正变更的字段；无变化直接关弹窗不提交', async () => {
        mockListSkills.mockResolvedValue(completed([skill('outline', {description: '旧描述', displayName: '大纲'})]));
        const renderer = await render();
        const props = await openEditInfo(renderer.root, 'outline');

        // 无变化：关弹窗、不提交。
        await act(async () => {
            props.onSubmit(['outline', '大纲', '旧描述']);
        });
        await flush();
        expect(mockUpdateSkillInfo).not.toHaveBeenCalled();
        expect(formDialogProps.at(-1)!.visible).toBe(false);

        // 只改描述：patch 只有 description。
        const reopened = await openEditInfo(renderer.root, 'outline');
        await act(async () => {
            reopened.onSubmit(['outline', '大纲', '新描述']);
        });
        await flush();
        expect(mockUpdateSkillInfo).toHaveBeenCalledTimes(1);
        expect(mockUpdateSkillInfo).toHaveBeenCalledWith({domain: 'global', name: 'outline'}, {description: '新描述'});
        // 成功收尾：成功提示 + 刷新清单 + 关弹窗（旧 onSaved 语义）。
        expect(mockShowToast).toHaveBeenCalledWith(coreT({key: 'ui.skills.info_saved'}), {kind: 'success'});
        expect(formDialogProps.at(-1)!.visible).toBe(false);
        expect(mockListSkills.mock.calls.length).toBeGreaterThan(1);
    });

    it('改名提交进 newName（展示名/描述不动就不进 patch）', async () => {
        mockListSkills.mockResolvedValue(completed([skill('outline')]));
        const renderer = await render();
        const props = await openEditInfo(renderer.root, 'outline');

        await act(async () => {
            props.onSubmit(['polished-name', '', '']);
        });
        await flush();

        expect(mockUpdateSkillInfo).toHaveBeenCalledTimes(1);
        expect(mockUpdateSkillInfo).toHaveBeenCalledWith({domain: 'global', name: 'outline'}, {newName: 'polished-name'});
    });
});
