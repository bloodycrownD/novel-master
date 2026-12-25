/**
 * 设置·技能管理页（ui 组件层版）行为测试：
 * 全局 / 项目页签切换、项目技能按项目分卡（卡头是表单分组头：项目名分组标题（无图标）+
 * 「N 个技能」小字，卡身技能行）、
 * 空态新建入口（进 SkillForm 表单页）、顶栏加号浮窗菜单两项（新建技能 / 导入 ZIP）、
 * 长按进入的批量态（行尾开关换勾选圈、底部胶囊删除 / 导出两颗：导出恰 1 个有效选中才可用）、
 * 行交互（有效行点击进编辑页；无效行整行不可点、行上「有效 / 无效」徽标、无效行不显示开关）、
 * 行尾启用开关（正极性直读 !item.disabled；写库成功只翻本行不重拉列表；失败 toast 保持原值）、
 * 页签行尾「?」说明弹窗。
 * 行组件（ListCard / ListRow / Tabs）不 mock，断言走 testID 与行组件的 props / 徽标节点；
 * 多选态顶栏覆盖读 headerOverrides（动作位是 BatchMode 写的全选开关），底部胶囊直接读
 * BatchActionCapsule 的操作项 props。浮窗菜单走真实 PopoverMenu（helpers/ui-test-utils 驱动）。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Skill} from '@novel-master/core/model/skills';
import {Result} from '@novel-master/core/common';
import {Badge} from '@/ui/badge/Badge';
import {coreT} from '@/lib/utils/i18n/core';
import {skillImportSlot} from '@/lib/hooks/skills/skill-import-callback';
import type {SkillImportPayload} from '@/lib/model/skills/skill-import';

const mockQueryByLocation = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockListProjects = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockUpdateByParams = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockDeleteByParams = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockExportZip = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockSaveExportBytes = jest.fn<(...args: unknown[]) => Promise<unknown>>();

// 确认弹窗桥替身：本套件只断言「删除入口弹了确认」与「说明弹窗是单按钮告知」，不点确认（回填取消侧即可）。
const mockAppConfirm = jest.fn<(...args: unknown[]) => Promise<unknown>>();
jest.mock('@/lib/app-confirm', () => ({AppConfirm: {confirm: (...args: unknown[]) => mockAppConfirm(...args)}}));

// 屏幕已切登记表取件（spec §10.4）：Container.get 接 fake-services 槽，skills / projectService /
// vfsIoDocumentManager 三个槽按现行组件消费面填（queryByLocation / updateByParams / deleteByParams /
// exportZip + 项目清单 + 导出落盘），槽在 beforeEach 里现填（resetFakeServices 防串测）。
jest.mock('@/lib/container', () => ({Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)}}));
import {fakeServices, resetFakeServices} from '../test-utils/fake-services';

const TOKENS = {background: '#fff', surface: '#f8f8f8', surfaceElevated: '#fff', text: '#111', textSecondary: '#666', textTertiary: '#999', border: '#ddd', borderLight: '#eee', primary: '#007aff', danger: '#f00', alwaysWhite: '#fff', radiusFull: 999, menuCornerRadius: 12, tabBarBackground: '#fff', surfaceVariant: '#eee', primaryContainer: '#dde8ff', onPrimaryContainer: '#123', errorContainer: '#fdd', onErrorContainer: '#900', onSurfaceVariant: '#345'};
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual<Record<string, unknown>>('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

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
const mockPickZip = jest.fn<(...args: unknown[]) => Promise<unknown>>();
jest.mock('@/lib/hooks/skills/use-skill-zip-pick', () => ({useSkillZipPick: () => ({picking: false, pick: mockPickZip})}));

import {SkillsSettingsScreen} from '@/screens/skills/SkillsSettingsScreen';

/** 技能行替身：以 Skill.prototype 为原型（组件 toggleLoad 会调 item.with({disabled})，with 落在原型上）。 */
const skill = (name: string, patch: Partial<Skill> = {}): Skill =>
    Object.assign(Object.create(Skill.prototype) as Skill, {
        name,
        domain: 'global',
        projectId: null,
        version: 0,
        source: null,
        description: null,
        displayName: null,
        disabled: false,
        valid: true,
        overridden: false,
        ...patch,
    });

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

/** 行尾开关的可访问性状态（PreferenceSwitch 的 checked = value、disabled）。 */
const switchState = (root: TestRenderer.ReactTestInstance, testID: string) => root.findAll(n => n.props && n.props.testID === testID && n.props.accessibilityState != null)[0]!.props.accessibilityState;

/** 多选胶囊操作项的可访问性状态（BatchActionCapsule 的 disabled）。 */
const capsuleState = (root: TestRenderer.ReactTestInstance, key: string) => root.findAll(n => n.props && n.props.testID === `skills-settings-batch-${key}` && n.props.accessibilityState != null)[0]!.props.accessibilityState;

beforeEach(() => {
    jest.clearAllMocks();
    resetFakeServices();
    headerOverrides.length = 0;
    skillImportSlot.take();
    mockAppConfirm.mockResolvedValue(null);
    fakeServices('projectService', {list: (...args: unknown[]) => mockListProjects(...args)});
    fakeServices('skills', {
        queryByLocation: (...args: unknown[]) => mockQueryByLocation(...args),
        updateByParams: (...args: unknown[]) => mockUpdateByParams(...args),
        deleteByParams: (...args: unknown[]) => mockDeleteByParams(...args),
        exportZip: (...args: unknown[]) => mockExportZip(...args),
    });
    fakeServices('vfsIoDocumentManager', {saveExportBytes: (...args: unknown[]) => mockSaveExportBytes(...args)});
    mockListProjects.mockResolvedValue(Result.ok([]));
    mockQueryByLocation.mockResolvedValue(Result.ok([]));
    mockUpdateByParams.mockResolvedValue(Result.ok(undefined));
    mockDeleteByParams.mockResolvedValue(Result.ok(undefined));
    mockExportZip.mockResolvedValue(Result.ok(new Uint8Array([1])));
    mockSaveExportBytes.mockResolvedValue(Result.ok({kind: 'completed', value: undefined}));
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
        mockListProjects.mockResolvedValue(Result.ok([{id: 'p1', name: '小说甲'}, {id: 'p2', name: '随笔乙'}]));
        mockQueryByLocation.mockImplementation(async (filter: unknown) => {
            const f = filter as {domain: string; projectId?: string};
            if (f.domain === 'global') {
                return Result.ok([skill('outline'), skill('polish')]);
            }
            return Result.ok(f.projectId === 'p1' ? [skill('outline', {description: '项目内大纲'})] : []);
        });
        const renderer = await render();

        expect(has(renderer.root, 'skills-settings-tab-global')).toBe(true);
        expect(has(renderer.root, 'skills-settings-tab-project')).toBe(true);
        expect(has(renderer.root, 'skills-settings-row-outline')).toBe(true);
        expect(has(renderer.root, 'skills-settings-row-polish')).toBe(true);
        // 全局技能被项目副本覆盖：徽标是被覆盖文案（覆盖档优先于有效档，neutral）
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
        // 卡身技能行：描述进小字（ListRow 的 help），行尾启用开关在。
        expect(has(renderer.root, 'skills-settings-row-outline')).toBe(true);
        expect(has(renderer.root, 'skills-settings-row-polish')).toBe(false);
        expect(rowProps(renderer.root, 'skills-settings-row-outline').help).toContain('项目内大纲');
        expect(has(renderer.root, 'skills-settings-row-outline-switch')).toBe(true);
    });

    it('全局页签有效行点击进编辑页；行尾是启用开关（正极性直读 !item.disabled）、「有效」徽标常显，无更多菜单', async () => {
        mockQueryByLocation.mockResolvedValue(Result.ok([skill('polish', {disabled: true})]));
        const renderer = await render();

        await press(renderer.root, 'skills-settings-row-polish');

        expect(mockNavigate).toHaveBeenCalledWith('SkillForm', {mode: 'edit', domain: 'global', name: 'polish'});
        expect(has(renderer.root, 'skills-settings-row-polish-switch')).toBe(true);
        expect(has(renderer.root, 'skills-settings-menu-polish')).toBe(false);
        // 正极性：checked = !item.disabled，disabled:true → checked:false。
        expect(switchState(renderer.root, 'skills-settings-row-polish-switch')).toEqual({checked: false, disabled: false});
        const badges = badgesOf(renderer.root, 'skills-settings-row-polish');
        expect(badges).toHaveLength(1);
        expect(badges[0]!.props.tone).toBe('primary');
        expect(badges[0]!.props.children).toBe(coreT({key: 'ui.skills.valid_tag'}));
    });

    it('项目页签有效行点击进编辑页（带 projectId 定位）', async () => {
        mockListProjects.mockResolvedValue(Result.ok([{id: 'p1', name: '小说甲'}]));
        mockQueryByLocation.mockImplementation(async (filter: unknown) => ((filter as {domain: string}).domain === 'global' ? Result.ok([]) : Result.ok([skill('outline')])));
        const renderer = await render();
        await press(renderer.root, 'skills-settings-tab-project');

        await press(renderer.root, 'skills-settings-row-outline');

        expect(mockNavigate).toHaveBeenCalledWith('SkillForm', {mode: 'edit', domain: 'project', name: 'outline', projectId: 'p1'});
    });
});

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
        // 并直调菜单项的 onPress（浮窗卡片本身的行为由 PopoverMenu 自己的套件覆盖）。
        const popover = action.action!;
        expect(popover.props.testID).toBe('skills-settings-create-menu');
        expect(popover.props.items!.map(item => item.label)).toEqual([coreT({key: 'ui.skills.new_title'}), coreT({key: 'ui.skills.menu_import_zip'})]);

        await act(async () => {
            popover.props.items![0]!.onPress();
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

describe('SkillsSettingsScreen 行开关', () => {
    it('拨项目行开关：updateByParams(项目定位, disabled=true)；成功只翻本行、不重拉列表', async () => {
        mockListProjects.mockResolvedValue(Result.ok([{id: 'p1', name: '小说甲'}]));
        mockQueryByLocation.mockImplementation(async (filter: unknown) => ((filter as {domain: string}).domain === 'global' ? Result.ok([]) : Result.ok([skill('outline')])));
        const renderer = await render();
        await press(renderer.root, 'skills-settings-tab-project');
        expect(switchState(renderer.root, 'skills-settings-row-outline-switch')).toEqual({checked: true, disabled: false});

        const callsBefore = mockQueryByLocation.mock.calls.length;
        await act(async () => {
            tappable(renderer.root, 'skills-settings-row-outline-switch').props.onPress();
        });
        await flush();

        expect(mockUpdateByParams).toHaveBeenCalledWith({domain: 'project', projectId: 'p1', name: 'outline'}, expect.objectContaining({name: 'outline', disabled: true}));
        expect(switchState(renderer.root, 'skills-settings-row-outline-switch')).toEqual({checked: false, disabled: false});
        expect(mockQueryByLocation.mock.calls.length).toBe(callsBefore);
    });

    it('拨全局行开关：updateByParams(全局定位, disabled=true)；成功只翻本行', async () => {
        mockQueryByLocation.mockResolvedValue(Result.ok([skill('polish')]));
        const renderer = await render();
        expect(switchState(renderer.root, 'skills-settings-row-polish-switch')).toEqual({checked: true, disabled: false});

        await act(async () => {
            tappable(renderer.root, 'skills-settings-row-polish-switch').props.onPress();
        });
        await flush();

        expect(mockUpdateByParams).toHaveBeenCalledWith({domain: 'global', name: 'polish'}, expect.objectContaining({name: 'polish', disabled: true}));
        expect(switchState(renderer.root, 'skills-settings-row-polish-switch')).toEqual({checked: false, disabled: false});
    });

    it('写库失败（关闭）：toast「关闭失败」、开关保持原值（不做乐观翻转）、无 reload', async () => {
        mockQueryByLocation.mockResolvedValue(Result.ok([skill('polish')]));
        mockUpdateByParams.mockResolvedValue(Result.err(new Error('disk full')));
        const renderer = await render();

        const callsBefore = mockQueryByLocation.mock.calls.length;
        await act(async () => {
            tappable(renderer.root, 'skills-settings-row-polish-switch').props.onPress();
        });
        await flush();

        expect(switchState(renderer.root, 'skills-settings-row-polish-switch')).toEqual({checked: true, disabled: false});
        expect(mockQueryByLocation.mock.calls.length).toBe(callsBefore);
        expect(mockShowToast).toHaveBeenCalledTimes(1);
        expect(String(mockShowToast.mock.calls[0]![0])).toContain(coreT({key: 'ui.skills.disable_failed'}));
    });

    it('写库失败（启用）：toast「启用失败」、开关保持原值', async () => {
        mockQueryByLocation.mockResolvedValue(Result.ok([skill('polish', {disabled: true})]));
        mockUpdateByParams.mockResolvedValue(Result.err(new Error('disk full')));
        const renderer = await render();

        await act(async () => {
            tappable(renderer.root, 'skills-settings-row-polish-switch').props.onPress();
        });
        await flush();

        expect(switchState(renderer.root, 'skills-settings-row-polish-switch')).toEqual({checked: false, disabled: false});
        expect(String(mockShowToast.mock.calls[0]![0])).toContain(coreT({key: 'ui.skills.enable_failed'}));
    });

    it('失效行：整行不可点（无导航）、徽标「无效」、不显示开关、多选勾选圈可用', async () => {
        mockQueryByLocation.mockResolvedValue(Result.ok([skill('broken', {valid: false})]));
        const renderer = await render();

        await press(renderer.root, 'skills-settings-row-broken');
        expect(mockNavigate).not.toHaveBeenCalled();
        const badges = badgesOf(renderer.root, 'skills-settings-row-broken');
        expect(badges[0]!.props.tone).toBe('error');
        // 无效技能不显示行尾开关（重新启用走编辑页修 front matter），勾选圈只在多选态出现。
        expect(has(renderer.root, 'skills-settings-row-broken-switch')).toBe(false);

        await act(async () => {
            tappable(renderer.root, 'skills-settings-row-broken').props.onLongPress();
        });
        expect(has(renderer.root, 'skills-settings-row-broken-check')).toBe(true);
    });
});

describe('SkillsSettingsScreen 批量态', () => {
    it('长按行进入批量态：顶栏标题换已选计数、返回键退出、动作位换全选开关、行尾开关换勾选圈；退出后恢复', async () => {
        mockQueryByLocation.mockResolvedValue(Result.ok([skill('polish')]));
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
        // 行尾的开关让位给勾选框
        expect(has(renderer.root, 'skills-settings-row-polish-switch')).toBe(false);
        expect(has(renderer.root, 'skills-settings-row-polish-check')).toBe(true);
        // 底部胶囊「删除 / 导出」两颗：删除可点，按下走确认弹窗。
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

    it('项目页签多选（4C）：卡头不动，技能行尾开关换勾选圈；长按进入', async () => {
        mockListProjects.mockResolvedValue(Result.ok([{id: 'p1', name: '小说甲'}]));
        mockQueryByLocation.mockImplementation(async (filter: unknown) => ((filter as {domain: string}).domain === 'global' ? Result.ok([]) : Result.ok([skill('outline'), skill('polish')])));
        const renderer = await render();
        await press(renderer.root, 'skills-settings-tab-project');

        expect(has(renderer.root, 'skills-settings-row-outline-check')).toBe(false);
        await act(async () => {
            tappable(renderer.root, 'skills-settings-row-outline').props.onLongPress();
        });

        // 卡头不受多选影响（没有勾选圈），行尾换勾选圈。
        expect(has(renderer.root, 'skills-settings-group-header-小说甲-check')).toBe(false);
        expect(has(renderer.root, 'skills-settings-row-outline-check')).toBe(true);
        expect(has(renderer.root, 'skills-settings-row-outline-switch')).toBe(false);
        expect(headerOverrides.at(-1)?.title).toBe(coreT({key: 'ui.common.selected_count', params: {count: '1'}}));
    });

    it('失效技能行带 error 徽标；同时被覆盖时徽标只放失效、被覆盖文案进小字', async () => {
        mockListProjects.mockResolvedValue(Result.ok([{id: 'p1', name: '小说甲'}]));
        mockQueryByLocation.mockImplementation(async (filter: unknown) => ((filter as {domain: string}).domain === 'global' ? Result.ok([skill('broken', {valid: false})]) : Result.ok([skill('broken')])));
        const renderer = await render();

        const brokenBadges = badgesOf(renderer.root, 'skills-settings-row-broken');
        expect(brokenBadges).toHaveLength(1);
        expect(brokenBadges[0]!.props.tone).toBe('error');
        expect(String(brokenBadges[0]!.props.children)).toContain(coreT({key: 'ui.skills.invalid_default_reason'}));
        expect(rowProps(renderer.root, 'skills-settings-row-broken').subtitle).toContain(coreT({key: 'ui.skills.overridden_tag'}));
    });

    it('多选胶囊两颗：删除在前、导出在后；导出恰 1 个有效选中才可用（0 / 2 个、或唯一选中的是无效行都置灰）', async () => {
        mockQueryByLocation.mockResolvedValue(Result.ok([skill('alpha'), skill('beta'), skill('broken', {valid: false})]));
        const renderer = await render();

        // 长按进多选并勾上 alpha（有效）→ 导出可用。
        await act(async () => {
            tappable(renderer.root, 'skills-settings-row-alpha').props.onLongPress();
        });
        // 同一操作项在元素树里会因 Pressable 内部转发 accessibilityState 命中多个节点：按首次出现去重后断言顺序。
        const order = [...new Set(renderer.root.findAll(n => n.props && (n.props.testID === 'skills-settings-batch-delete' || n.props.testID === 'skills-settings-batch-export') && n.props.accessibilityState != null).map(n => n.props.testID))];
        expect(order).toEqual(['skills-settings-batch-delete', 'skills-settings-batch-export']);
        expect(capsuleState(renderer.root, 'export')).toEqual({disabled: false});

        // 勾上 beta（点行在多选态=勾选）→ 2 个选中 → 置灰。
        await act(async () => {
            tappable(renderer.root, 'skills-settings-row-beta').props.onPress();
        });
        await flush();
        expect(capsuleState(renderer.root, 'export')).toEqual({disabled: true});

        // 退回只勾 alpha，再换成勾无效行 → 置灰。
        await act(async () => {
            tappable(renderer.root, 'skills-settings-row-beta').props.onPress();
            (headerOverrides.at(-1)!.onBack as () => void)();
        });
        await flush();
        await act(async () => {
            tappable(renderer.root, 'skills-settings-row-broken').props.onLongPress();
        });
        expect(capsuleState(renderer.root, 'export')).toEqual({disabled: true});
    });

    it('勾 1 个有效行点导出：走单技能导出（exportZip 收到定位、saveExportBytes 收到 zip 文件名）', async () => {
        mockQueryByLocation.mockResolvedValue(Result.ok([skill('alpha')]));
        const renderer = await render();

        await act(async () => {
            tappable(renderer.root, 'skills-settings-row-alpha').props.onLongPress();
        });
        await act(async () => {
            renderer.root.findAll(n => n.props && n.props.testID === 'skills-settings-batch-export' && typeof n.props.onPress === 'function')[0]!.props.onPress();
        });
        await flush();

        expect(mockExportZip).toHaveBeenCalledWith({domain: 'global', projectId: undefined, name: 'alpha'});
        expect(mockSaveExportBytes).toHaveBeenCalledWith(expect.any(Uint8Array), 'alpha.zip');
        expect(mockShowToast).toHaveBeenCalledWith(coreT({key: 'ui.common.zip_saved'}), {kind: 'success'});
    });
});

describe('SkillsSettingsScreen 页签说明', () => {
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
});