/**
 * 设置·技能管理页（ui 组件层版）行为测试：
 * 全局 / 项目页签切换、项目技能按项目分卡（卡头是表单分组头：项目名分组标题（无图标）+
 * 「N 个技能」小字，卡身技能行）、
 * 空态新建入口（进 SkillForm 表单页）、顶栏加号浮窗菜单两项（新建技能 / 导入 ZIP）、
 * 长按进入的批量态（行尾「更多」换勾选圈、底部胶囊删除）、失效技能行的 error 徽标、
 * 页签行尾「?」说明弹窗、行菜单「查看」直达 SKILL.md、「编辑信息」进 SkillForm 编辑模式。
 * 行组件（ListCard / ListRow / Tabs）不 mock，断言走 testID 与行组件的 props / 徽标节点；
 * 多选态顶栏覆盖读 headerOverrides（动作位是 BatchMode 写的全选开关），底部胶囊直接读
 * BatchActionCapsule 的操作项 props。浮窗菜单走真实 PopoverMenu（helpers/ui-test-utils 驱动）。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import type {SkillListItem} from '@novel-master/core/skills';
import {Badge} from '@/ui/badge/Badge';
import {coreT} from '@/i18n/core';
import {skillImportSlot, type SkillImportPayload} from '@/lib/hooks/skills/skill-import-callback';
import {openPopoverMenu, popoverItemLabels, pressPopoverItem} from './helpers/ui-test-utils';

const mockListSkills = jest.fn();
const mockListProjects = jest.fn();
const mockDeleteSkill = jest.fn();

// 确认弹窗桥替身：本套件只断言「删除入口弹了确认」与「说明弹窗是单按钮告知」，不点确认（回填取消侧即可）。
const mockAppConfirm = jest.fn();
jest.mock('@/lib/app-confirm', () => ({AppConfirm: {confirm: (...args: unknown[]) => mockAppConfirm(...args)}}));

/** listSkills 返回的是 Outcome（不是 Result）：成功分支带 kind: 'completed'。 */
const completed = <T,>(value: T) => ({kind: 'completed' as const, value});

jest.mock('@/lib/service/services', () => ({
    Services: {get: () => ({skills: {
        projects: {list: (...args: unknown[]) => mockListProjects(...args)},
        service: () => ({
            listSkills: (...args: unknown[]) => mockListSkills(...args),
            deleteSkill: (...args: unknown[]) => mockDeleteSkill(...args),
        }),
    }})},
}));

const TOKENS = {background: '#fff', surface: '#f8f8f8', surfaceElevated: '#fff', text: '#111', textSecondary: '#666', textTertiary: '#999', border: '#ddd', borderLight: '#eee', primary: '#007aff', danger: '#f00', alwaysWhite: '#fff', radiusFull: 999, menuCornerRadius: 12, tabBarBackground: '#fff', surfaceVariant: '#eee', primaryContainer: '#dde8ff', onPrimaryContainer: '#123', errorContainer: '#fdd', onErrorContainer: '#900', onSurfaceVariant: '#345'};
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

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
jest.mock('@/components/context/HeaderContext', () => ({
    useStackOverrideSetter: () => (override: Record<string, unknown> | undefined) => headerOverrides.push(override),
}));
jest.mock('@/lib/hooks/common/useBatchBackExit', () => ({useBatchBackExit: jest.fn()}));

// 「导入 ZIP」入口的选包动作替身：注入 picked 载荷，断言写槽 + 导航。
const mockPickZip = jest.fn();
jest.mock('@/lib/hooks/skills/use-skill-zip-pick', () => ({useSkillZipPick: () => ({picking: false, pick: mockPickZip})}));

import {SkillsSettingsScreen} from '@/screens/skills/SkillsSettingsScreen';

const skill = (name: string, patch: Partial<SkillListItem> = {}) => ({name, description: '', valid: true, ...patch}) as unknown as SkillListItem;

const importPayload = (): SkillImportPayload => ({bytes: new Uint8Array([1]), fileName: 'outline-skill.zip', preview: {name: 'outline', description: 'd', skillMd: '---\nname: "outline"\ndescription: "d"\n---\n', fileCount: 1, valid: true}});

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

/** 行子树里的徽标节点（ListCard / ListRow 的徽标槽位）。 */
const badgesOf = (root: TestRenderer.ReactTestInstance, testID: string) => rowOf(root, testID).findAll(node => node.type === Badge);

/** 带该 testID 的行节点（行根 Pressable），供在行子树里找徽标。 */
const rowOf = (root: TestRenderer.ReactTestInstance, testID: string) => root.findAll(n => n.props && n.props.testID === testID)[0]!;

/** 打开技能行的 ⋮ 浮窗菜单（真实 PopoverMenu），返回卡片节点。 */
async function openRowMenu(root: TestRenderer.ReactTestInstance, name: string) {
    return openPopoverMenu(root, `skills-settings-menu-${name}`, `skills-settings-menu-content-${name}`);
}

beforeEach(() => {
    jest.clearAllMocks();
    headerOverrides.length = 0;
    skillImportSlot.take();
    mockAppConfirm.mockResolvedValue(null);
    mockDeleteSkill.mockResolvedValue({ok: true, value: undefined});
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

    it('默认全局页签只列全局技能；切到项目页签按项目分卡（卡头项目名 + N 个技能，卡身技能行）', async () => {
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

        // 一个项目一张分组卡：卡头是表单分组头（项目名分组标题 + 「N 个技能」小字），没有技能的项目不出卡。
        expect(has(renderer.root, 'skills-settings-group-小说甲')).toBe(true);
        expect(has(renderer.root, 'skills-settings-group-随笔乙')).toBe(false);
        const groupHeader = rowProps(renderer.root, 'skills-settings-group-header-小说甲');
        expect(groupHeader.title).toBe('小说甲');
        expect(groupHeader.status).toBe(coreT({key: 'ui.skills.skill_count', params: {count: '1'}}));
        // 卡身技能行：描述进小字（ListRow 的 help），行尾「更多」菜单在。
        expect(has(renderer.root, 'skills-settings-row-outline')).toBe(true);
        expect(has(renderer.root, 'skills-settings-row-polish')).toBe(false);
        expect(rowProps(renderer.root, 'skills-settings-row-outline').help).toContain('项目内大纲');
        expect(has(renderer.root, 'skills-settings-menu-outline')).toBe(true);
    });

    it('点行进技能详情；行尾菜单按钮存在', async () => {
        mockListSkills.mockResolvedValue(completed([skill('polish')]));
        const renderer = await render();

        await press(renderer.root, 'skills-settings-row-polish');

        expect(mockNavigate).toHaveBeenCalledWith('SkillDetail', {domain: 'global', name: 'polish'});
        expect(has(renderer.root, 'skills-settings-menu-polish')).toBe(true);
    });
});

/** 元素树直读工具（不开第二个 TestRenderer）：沿 props.children 找第一个命中的元素。 */
type ReactElementLike = {type: unknown; props: {testID?: string; children?: unknown}};
function findElementByTestID(el: unknown, testID: string): ReactElementLike | null {
    if (el == null || typeof el !== 'object') {
        return null;
    }
    const candidate = el as ReactElementLike;
    if (candidate.props?.testID === testID) {
        return candidate;
    }
    const children = candidate.props?.children;
    if (Array.isArray(children)) {
        for (const child of children) {
            const found = findElementByTestID(child, testID);
            if (found != null) {
                return found;
            }
        }
        return null;
    }
    return findElementByTestID(children, testID);
}

describe('SkillsSettingsScreen 空态与入口', () => {
    it('空态的「新建」文字按钮进 SkillForm 表单页（带来源页签）', async () => {
        const renderer = await render();

        expect(has(renderer.root, 'skills-settings-state')).toBe(true);
        await press(renderer.root, 'skills-settings-state-action');

        expect(mockNavigate).toHaveBeenCalledWith('SkillForm', {mode: 'create', fromTab: 'global'});
    });

    it('顶栏加号浮窗菜单两项（新建技能 / 导入 ZIP）；点「新建技能」进表单页且带当前页签', async () => {
        await render();
        const action = headerOverrides.at(-1)! as {action?: {props: {testID?: string; items?: {label: string; onPress: () => void}[]}}};
        expect(action.action).toBeTruthy();

        // 顶栏动作位是 PopoverMenu 包着加号锚点：直接断言元素契约（锚点 testID + 两项文案），
        // 并直调菜单项的 onPress（浮窗卡片本身的行为由 PopoverMenu 自己的套件与行菜单用例覆盖）。
        const popover = action.action!;
        expect(popover.props.testID).toBe('skills-settings-create-menu');
        expect(findElementByTestID(popover, 'skills-settings-new')).toBeTruthy();
        const items = popover.props.items!;
        expect(items.map(item => item.label)).toEqual([coreT({key: 'ui.skills.new_title'}), coreT({key: 'ui.skills.menu_import_zip'})]);

        await act(async () => {
            items[0]!.onPress();
        });
        await flush();
        expect(mockNavigate).toHaveBeenCalledWith('SkillForm', {mode: 'create', fromTab: 'global'});
    });

    it('点「导入 ZIP」先选 zip（预检通过）写载荷槽再进导入表单页', async () => {
        mockPickZip.mockResolvedValue({kind: 'picked', payload: importPayload()});
        await render();
        const popover = (headerOverrides.at(-1)! as {action: {props: {items: {label: string; onPress: () => void}[]}}}).action;
        const items = popover.props.items;

        await act(async () => {
            items[1]!.onPress();
        });
        await flush();

        expect(skillImportSlot.take()).toMatchObject({fileName: 'outline-skill.zip'});
        expect(mockNavigate).toHaveBeenCalledWith('SkillForm', {mode: 'import', fromTab: 'global'});
    });

    it('选包预检失败 toast 失败信息，不导航', async () => {
        mockPickZip.mockResolvedValue({kind: 'failed', message: '包坏了'});
        await render();
        const popover = (headerOverrides.at(-1)! as {action: {props: {items: {label: string; onPress: () => void}[]}}}).action;

        await act(async () => {
            popover.props.items[1]!.onPress();
        });
        await flush();

        expect(mockShowToast).toHaveBeenCalledWith('包坏了', {kind: 'error'});
        expect(mockNavigate).not.toHaveBeenCalled();
    });
});

describe('SkillsSettingsScreen 批量态', () => {
    it('长按行进入批量态：顶栏标题换已选计数、返回键退出、动作位换全选开关、底部胶囊出删除；退出后恢复', async () => {
        mockListSkills.mockResolvedValue(completed([skill('polish')]));
        const renderer = await render();

        // 顶栏排法同 MCP 配置页：动作位是「新建」浮窗菜单（锚点加号）、菜单位是主题色「?」。
        expect(headerOverrides.at(-1)?.blendWithPage).toBe(true);
        expect(headerOverrides.at(-1)?.action).toMatchObject({props: {testID: 'skills-settings-create-menu'}});
        expect(headerOverrides.at(-1)?.showMenu).toBe(true);
        expect(headerOverrides.at(-1)?.menuIcon).toBeTruthy();
        await act(async () => {
            tappable(renderer.root, 'skills-settings-row-polish').props.onLongPress();
        });

        // 多选态：标题换成「已选 1 项」、返回键退出多选、动作位是全选开关（「新建」让位）。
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
        expect(headerOverrides.at(-1)?.action).toMatchObject({props: {testID: 'skills-settings-create-menu'}});
        expect(headerOverrides.at(-1)?.showMenu).toBe(true);
        expect(has(renderer.root, 'skills-settings-batch-capsule')).toBe(false);
    });

    it('项目页签多选（4C）：卡头不动，技能行尾「更多」换勾选圈；长按进入', async () => {
        mockListProjects.mockResolvedValue([{id: 'p1', name: '小说甲'}]);
        mockListSkills.mockImplementation(async (scope: unknown) => (scope === 'global' ? completed([]) : completed([skill('outline'), skill('polish')])));
        const renderer = await render();
        await press(renderer.root, 'skills-settings-tab-project');

        expect(has(renderer.root, 'skills-settings-row-outline-check')).toBe(false);
        await act(async () => {
            tappable(renderer.root, 'skills-settings-row-outline').props.onLongPress();
        });

        // 卡头不受多选影响（没有勾选圈），行尾换勾选圈。
        expect(has(renderer.root, 'skills-settings-group-header-小说甲-check')).toBe(false);
        expect(has(renderer.root, 'skills-settings-row-outline-check')).toBe(true);
        expect(has(renderer.root, 'skills-settings-menu-outline')).toBe(false);
        expect(headerOverrides.at(-1)?.title).toBe(coreT({key: 'ui.common.selected_count', params: {count: '1'}}));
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

    it('「编辑信息」进 SkillForm 表单页（编辑模式，带目标技能定位）', async () => {
        mockListProjects.mockResolvedValue([{id: 'p1', name: '小说甲'}]);
        mockListSkills.mockImplementation(async (scope: unknown) => (scope === 'global' ? completed([skill('outline')]) : completed([])));
        const renderer = await render();
        const card = await openRowMenu(renderer.root, 'outline');

        await act(async () => {
            pressPopoverItem(card, coreT({key: 'ui.skills.edit_info'}));
        });
        await flush();

        expect(mockNavigate).toHaveBeenCalledWith('SkillForm', {mode: 'edit', domain: 'global', name: 'outline'});
    });
});
