/**
 * SkillFormScreen（技能表单页）行为测试（风格稿 skill-forms 1A/1B/1D/2A/2B）：
 * - 范围按来源页签默认；切到项目出现「所属项目」行；带 defaultProjectId 预选但仍可换；
 * - 底部胶囊主按钮的置灰条件（展示名/名称必填、名称非法、导入未带包）；edit 模式无胶囊；
 * - 名称行可编辑：建议值随展示名自动生成（suggestSkillName），手改后不再跟随、
 *   清空后恢复跟随；纯中文生成不出建议值时留空待填（占位符引导，不就地报错）；
 * - 导入模式：压缩包卡带文件名、展示名/描述按包预填；创建落盘走查重 + goBack 返回上一页；
 *   提交失败只 toast 核心层错误（不假成功、不返回）；
 * - 编辑模式：范围并进基本信息卡第一行（可点值行弹目标范围选择：选当前范围无
 *   操作、选新范围调 moveSkill 且成功后范围行 / 跳文件页 / 后续写入定位跟进新
 *   范围、失败弹核心层错误且范围保持原值、移动期间范围行与三字段禁用），展示名 /
 *   技能名称 / 描述三行就地提交（点确定即落库：updateSkillInfo 单字段提交，改名走
 *   newName；失败只弹「设置失败」toast，无行下红字）；顶栏动作位两按钮：跳技能
 *   文件页（external 缺角方框 + 箭头图标）+ 红色删除（确认后删除并返回上一页）。
 *
 * 行组件（PreferenceRow 家族）不 mock：输入类行断言走行实例的 preference.value /
 * preference.onChange（draft）/ preference.onCommit（commit）；弹窗内的输入行为由
 * 行组件自己的套件覆盖。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import type {SkillListItem} from '@novel-master/core/service/skills';
import {AppError, type Result} from '@novel-master/core/common';
import {skillImportSlot} from '@/lib/hooks/skills/skill-import-callback';
import type {SkillImportPayload} from '@/lib/model/skills/skill-import';
import {coreT} from '@/lib/utils/i18n/core';
import {PreferenceSegmentRow} from '@/ui/preference-row/PreferenceSegmentRow';
import {PreferenceTextRow} from '@/ui/preference-row/PreferenceTextRow';
import {PreferenceLongTextBoxRow} from '@/ui/preference-row/PreferenceLongTextBoxRow';
import {PreferencePickerRow} from '@/ui/preference-row/PreferencePickerRow';
import {PreferenceRow} from '@/ui/preference-row/PreferenceRow';
import {fakeServices, resetFakeServices} from '../test-utils/fake-services';

const mockListSkills = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockListProjects = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockImportSkillZip = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockCreateSkillDoc = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockUpdateSkillInfo = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockDeleteSkill = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockMoveSkill = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockPickBytes = jest.fn();
const mockSessionSaveFile = jest.fn();

/** listSkills 返回的是 Outcome（不是 Result）：成功分支带 kind: 'completed'。 */
const completed = <T,>(value: T) => ({kind: 'completed' as const, value});

// 屏幕与 zip 拾取都已切 registry 取件（Container.get('skills') / get('files')）：测试按槽给替身（spec §10.1），读未填槽即抛。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

// 确认弹窗桥替身：编辑页顶栏删除走 AppConfirm（回填取消 / 确认两侧）。
const mockAppConfirm = jest.fn<(...args: unknown[]) => Promise<unknown>>();
jest.mock('@/lib/app-confirm', () => ({AppConfirm: {confirm: (...args: unknown[]) => mockAppConfirm(...args)}}));

const TOKENS = {background: '#fff', surface: '#f8f8f8', surfaceVariant: '#eee', text: '#111', textSecondary: '#666', textTertiary: '#999', border: '#ddd', borderLight: '#eee', primary: '#007aff', danger: '#f00', alwaysWhite: '#fff', fieldCornerRadius: 10, tabBarBackground: '#fff'};
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual<Record<string, unknown>>('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

const mockShowToast = jest.fn();
jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));

const mockNavigate = jest.fn();
const mockReplace = jest.fn();
const mockGoBack = jest.fn();
// navigation 对象引用要稳定：编辑模式的加载 effect 以它作依赖，每次渲染换引用会自激重载。
const mockNav = {navigate: mockNavigate, replace: mockReplace, goBack: mockGoBack};
let mockRouteParams: {mode: 'create' | 'import' | 'edit'; fromTab?: 'global' | 'project'; defaultProjectId?: string; domain?: 'global' | 'project'; name?: string; projectId?: string} = {mode: 'create', fromTab: 'global'};

jest.mock('@react-navigation/native', () => {
    const mockReact = require('react');
    return {
        useFocusEffect: (cb: () => void | (() => void)) => {
            mockReact.useEffect(cb, [cb]);
        },
        useIsFocused: () => true,
        useRoute: () => ({params: mockRouteParams}),
        useNavigation: () => mockNav,
    };
});

const headerOverrides: Array<Record<string, unknown> | undefined> = [];
jest.mock('@/components/context/HeaderContext', () => ({
    useStackOverrideSetter: () => (override: Record<string, unknown> | undefined) => headerOverrides.push(override),
}));

import {SkillFormScreen} from '@/screens/skills/SkillFormScreen';

function has(root: TestRenderer.ReactTestInstance, testID: string) {
    return root.findAll(n => n.props && n.props.testID === testID).length > 0;
}

/** 胶囊主按钮节点（testID 定位；置灰时 onPress 被卸掉，断言走 accessibilityState）。 */
function capsuleButton(root: TestRenderer.ReactTestInstance, testID: string): TestRenderer.ReactTestInstance {
    const nodes = root.findAll(n => n.props && n.props.testID === testID && n.props.accessibilityState != null);
    expect(nodes.length).toBeGreaterThanOrEqual(1);
    return nodes[0];
}

/** 最外层带该 testID 且挂了 onPress 回调的可用节点。 */
function tappable(root: TestRenderer.ReactTestInstance, testID: string): TestRenderer.ReactTestInstance {
    const nodes = root.findAll(n => n.props && n.props.testID === testID && typeof n.props.onPress === 'function');
    expect(nodes.length).toBeGreaterThanOrEqual(1);
    return nodes[0];
}

/** 该 testID 元素子树内按出现顺序收集的 testID 清单（断言行序用：范围行是基本信息卡第一行）。 */
function orderedTestIDs(root: TestRenderer.ReactTestInstance, testID: string): string[] {
    const nodes = root.findAll(n => n.props && n.props.testID === testID);
    expect(nodes.length).toBeGreaterThanOrEqual(1);
    return nodes[0]!.findAll(n => n.props && n.props.testID != null).map(n => n.props.testID as string);
}

/** 行的可点宿主节点（Pressable 层：accessibilityState 在这层；禁用时这层的 onPress 被卸掉）。 */
function rowPressable(root: TestRenderer.ReactTestInstance, testID: string): TestRenderer.ReactTestInstance {
    const nodes = root.findAll(n => n.props && n.props.testID === testID && n.props.accessibilityState != null);
    expect(nodes.length).toBeGreaterThanOrEqual(1);
    return nodes[0];
}

type TestPreference = {
    readonly mode: 'draft' | 'commit';
    readonly value: string;
    readonly onChange: (next: string) => void;
    readonly onCommit: (next: string) => Promise<Result<void, Error>>;
};
type TestRowProps<T extends {testID: string}> = Omit<T, 'preference'> & {readonly preference: TestPreference};

/** 带该 testID 的行实例 props（draft 行经 preference 读写；commit 行读 preference.mode / onCommit）。 */
function rowPropsOf<T extends {testID: string}>(root: TestRenderer.ReactTestInstance, type: React.ComponentType<T>, testID: string): TestRowProps<T> {
    const nodes = root.findAll(n => n.type === type && n.props.testID === testID);
    expect(nodes.length).toBeGreaterThanOrEqual(1);
    return nodes[0]!.props as unknown as TestRowProps<T>;
}

/** 元素树直读工具（不开第二个 TestRenderer）：沿 props.children 找第一个命中的元素。 */
type ReactElementLike = {type: unknown; props: {testID?: string; children?: unknown; onPress?: () => void}};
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
        renderer = TestRenderer.create(<SkillFormScreen />);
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

/** 点行打开输入弹窗并提交：走 PreferenceTextRow 的真实 commit 机器（乐观值 / 失败 toast / 回滚都在这条路径上）。 */
async function submitViaDialog(renderer: TestRenderer.ReactTestRenderer, testID: string, value: string) {
    await act(async () => {
        tappable(renderer.root, testID).props.onPress();
    });
    await flush();
    const dialog = renderer.root.findAll(n => n.props && n.props.testID === `${testID}-dialog` && typeof n.props.onSubmit === 'function')[0];
    expect(dialog).toBeDefined();
    await act(async () => {
        dialog!.props.onSubmit(value);
    });
    await flush();
}

const importPayload = (patch: Partial<SkillImportPayload> = {}): SkillImportPayload => ({
    bytes: new Uint8Array([1, 2]),
    fileName: 'outline-skill.zip',
    preview: {name: 'outline', description: '从包里读出的描述', skillMd: '---\nname: "outline"\ndescription: "从包里读出的描述"\n---\n\n# outline\n', fileCount: 2, valid: true},
    ...patch,
});

const skillItem = (patch: Partial<SkillListItem> = {}) => ({name: 'outline', description: '旧描述', valid: true, ...patch}) as unknown as SkillListItem;

beforeEach(() => {
    jest.clearAllMocks();
    headerOverrides.length = 0;
    // 屏幕读槽发生在渲染期：清场后按槽重填（spec §10.1，用例之间不串槽）。
    resetFakeServices();
    fakeServices('skills', {
        projects: {list: (...args: unknown[]) => mockListProjects(...args)},
        service: () => ({
            listSkills: (...args: unknown[]) => mockListSkills(...args),
            importSkillZip: (...args: unknown[]) => mockImportSkillZip(...args),
            createSkillDoc: (...args: unknown[]) => mockCreateSkillDoc(...args),
            updateSkillInfo: (...args: unknown[]) => mockUpdateSkillInfo(...args),
            deleteSkill: (...args: unknown[]) => mockDeleteSkill(...args),
            moveSkill: (...args: unknown[]) => mockMoveSkill(...args),
        }),
    });
    fakeServices('files', {pickBytes: mockPickBytes, sessionSaveFile: mockSessionSaveFile});
    mockRouteParams = {mode: 'create', fromTab: 'global'};
    mockAppConfirm.mockResolvedValue(null);
    mockDeleteSkill.mockResolvedValue({ok: true, value: undefined});
    mockMoveSkill.mockResolvedValue({ok: true, value: undefined});
    mockListProjects.mockResolvedValue({ok: true, value: [{id: 'p1', name: '长夜余火'}, {id: 'p2', name: '诡秘之主'}]});
    mockListSkills.mockResolvedValue(completed([]));
    // R2 提交编排成员：mock 回 Result 形态（成功带 written / skipped 计数）。
    mockImportSkillZip.mockResolvedValue({ok: true, value: {written: 1, skipped: 0}});
    mockCreateSkillDoc.mockResolvedValue({ok: true, value: {written: 1, skipped: 0}});
    mockUpdateSkillInfo.mockResolvedValue({ok: true, value: undefined});
});

describe('SkillFormScreen 范围行（基本信息卡第一行，风格稿 1A/1B）', () => {
    it('从全局页签进入范围默认全局，没有所属项目行；范围行在基本信息卡内、展示名行之前；切到项目出现所属项目行', async () => {
        mockRouteParams = {mode: 'create', fromTab: 'global'};
        const renderer = await render();

        expect(has(renderer.root, 'skill-form-scope-segment')).toBe(true);
        expect(has(renderer.root, 'skill-form-project')).toBe(false);
        // 独立范围卡已删（卡与卡头 testID 随卡消失）。
        expect(has(renderer.root, 'skill-form-scope')).toBe(false);
        expect(has(renderer.root, 'skill-form-scope-header')).toBe(false);
        // 范围行是基本信息卡第一行：分段行在展示名行之前。
        const basicIDs = orderedTestIDs(renderer.root, 'skill-form-basic');
        expect(basicIDs.indexOf('skill-form-scope-segment')).toBeGreaterThan(-1);
        expect(basicIDs.indexOf('skill-form-scope-segment')).toBeLessThan(basicIDs.indexOf('skill-form-display-name'));

        // 切分段到「项目」→ 所属项目行出现（PreferencePickerRow）。
        const segment = rowPropsOf(renderer.root, PreferenceSegmentRow, 'skill-form-scope-segment');
        await act(async () => {
            segment.preference.onChange('project');
        });
        await flush();

        expect(has(renderer.root, 'skill-form-project')).toBe(true);
    });

    it('从项目页签进入默认项目域；所属项目带 defaultProjectId 预选但仍可换', async () => {
        mockRouteParams = {mode: 'create', fromTab: 'project', defaultProjectId: 'p2'};
        const renderer = await render();

        expect(has(renderer.root, 'skill-form-project')).toBe(true);
        const picker = rowPropsOf(renderer.root, PreferencePickerRow, 'skill-form-project');
        expect(picker.preference.value).toBe('p2');

        // 仍可换。
        await act(async () => {
            picker.preference.onChange('p1');
        });
        expect(rowPropsOf(renderer.root, PreferencePickerRow, 'skill-form-project').preference.value).toBe('p1');
    });

    it('无预选时默认第一个项目', async () => {
        mockRouteParams = {mode: 'create', fromTab: 'project'};
        const renderer = await render();

        expect(rowPropsOf(renderer.root, PreferencePickerRow, 'skill-form-project').preference.value).toBe('p1');
    });
});

describe('SkillFormScreen 名称生成与置灰（风格稿 1A）', () => {
    it('技能名称行随展示名自动生成建议值；纯中文生成不出建议值时留空待填（不就地报错），按钮置灰', async () => {
        const renderer = await render();

        // 展示名空：按钮置灰，技能名称行空（占位符引导）。
        expect(capsuleButton(renderer.root, 'skill-form-create').props.accessibilityState).toEqual({disabled: true});
        const nameRow = rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-skill-name');
        expect(nameRow.preference.value).toBe('');
        expect(nameRow.placeholder).toBe(coreT({key: 'ui.skills.name_placeholder'}));

        const display = rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-display-name');
        await act(async () => {
            display.preference.onChange('章节大纲');
        });
        await flush();

        // 纯中文 → 建议值为空串：名称行留空待填、无红字、按钮仍置灰。
        expect(has(renderer.root, 'skill-form-error')).toBe(false);
        expect(rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-skill-name').preference.value).toBe('');
        expect(capsuleButton(renderer.root, 'skill-form-create').props.accessibilityState).toEqual({disabled: true});

        await act(async () => {
            rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-display-name').preference.onChange('Chapter Outline');
        });
        await flush();

        expect(rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-skill-name').preference.value).toBe('chapter-outline');
        expect(has(renderer.root, 'skill-form-error')).toBe(false);
    });

    it('手动改名后不再随展示名变化覆盖；清空名称后恢复跟随', async () => {
        const renderer = await render();
        await act(async () => {
            rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-display-name').preference.onChange('Chapter Outline');
        });
        await flush();
        expect(rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-skill-name').preference.value).toBe('chapter-outline');

        // 手改名称：之后再改展示名，名称不被覆盖。
        await act(async () => {
            rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-skill-name').preference.onChange('my-skill');
            rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-display-name').preference.onChange('Other Thing');
        });
        await flush();
        expect(rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-skill-name').preference.value).toBe('my-skill');

        // 清空名称 = 恢复跟随：名称回到新展示名的建议值。
        await act(async () => {
            rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-skill-name').preference.onChange('');
        });
        await flush();
        expect(rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-skill-name').preference.value).toBe('other-thing');
    });

    it('名称弹窗校验（create 口径）：非法字符集就地拦（弹窗内报错），空串放行（留空待填）', async () => {
        const renderer = await render();
        const nameRow = rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-skill-name');
        expect(nameRow.validate).toBeDefined();
        expect(nameRow.validate!('Big Name')).toBe(coreT({key: 'error.skill.invalid_name.pattern'}));
        expect(nameRow.validate!('ok-name')).toBeUndefined();
        expect(nameRow.validate!('')).toBeUndefined();
    });

    it('手改名称参与创建落盘：目录名是改后的最终名称，成功返回上一页（goBack，不进详情）', async () => {
        const renderer = await render();
        await act(async () => {
            rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-display-name').preference.onChange('Chapter Outline');
            rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-skill-name').preference.onChange('my-skill');
            rowPropsOf(renderer.root, PreferenceLongTextBoxRow, 'skill-form-description').preference.onChange('描述');
        });
        await flush();
        await press(renderer.root, 'skill-form-create');

        const submit = mockCreateSkillDoc.mock.calls[0]![0] as {name: string; displayName: string};
        expect(submit.name).toBe('my-skill');
        // 展示名随参数进核心：与改名后的最终名称比较、决定是否写 displayName 字段的是核心编排（断言对象搬家）。
        expect(submit.displayName).toBe('Chapter Outline');
        expect(mockGoBack).toHaveBeenCalledTimes(1);
        expect(mockReplace).not.toHaveBeenCalled();
    });

    it('展示名与描述都填好后按钮才可用；提交经 createSkillDoc + goBack 返回上一页', async () => {
        const renderer = await render();

        const display = rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-display-name');
        const desc = rowPropsOf(renderer.root, PreferenceLongTextBoxRow, 'skill-form-description');
        await act(async () => {
            display.preference.onChange('Chapter Outline');
        });
        await flush();
        // 描述必填：没填仍置灰。
        expect(capsuleButton(renderer.root, 'skill-form-create').props.accessibilityState).toEqual({disabled: true});

        await act(async () => {
            rowPropsOf(renderer.root, PreferenceLongTextBoxRow, 'skill-form-description').preference.onChange('生成章节大纲');
        });
        await flush();
        expect(capsuleButton(renderer.root, 'skill-form-create').props.accessibilityState).toEqual({disabled: false});

        await press(renderer.root, 'skill-form-create');

        // 查重随 R2 编排进核心（断言对象搬家）：端上只验提交入口与转调参数。
        expect(mockCreateSkillDoc).toHaveBeenCalledTimes(1);
        const submit = mockCreateSkillDoc.mock.calls[0]![0] as {domain: string; name: string; displayName: string; description: string};
        expect(submit.domain).toBe('global');
        expect(submit.name).toBe('chapter-outline');
        // 展示名随参数交给核心：front matter 补 displayName 字段的判定在核心编排内。
        expect(submit.displayName).toBe('Chapter Outline');
        expect(submit.description).toBe('生成章节大纲');
        expect(mockGoBack).toHaveBeenCalledTimes(1);
        expect(mockReplace).not.toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenCalledWith(coreT({key: 'ui.common.created'}), {kind: 'success'});
    });

    it('展示名与目录名相同时传等值参数（写不写 displayName 字段由核心判定）', async () => {
        const renderer = await render();
        await act(async () => {
            rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-display-name').preference.onChange('outline');
            rowPropsOf(renderer.root, PreferenceLongTextBoxRow, 'skill-form-description').preference.onChange('描述');
        });
        await flush();
        await press(renderer.root, 'skill-form-create');

        const submit = mockCreateSkillDoc.mock.calls[0]![0] as {name: string; displayName: string};
        expect(submit.displayName).toBe(submit.name);
    });

    it('项目域提交带 projectId；目标域重名核心回 err：只 toast 核心层错误、不返回（无行下红字）', async () => {
        mockRouteParams = {mode: 'create', fromTab: 'project'};
        // 查重随 R2 进核心编排（核心内部按 domain + projectId 查）；重名核心回 SKILL_ALREADY_EXISTS。
        mockCreateSkillDoc.mockResolvedValue({ok: false, error: new AppError('SKILL_ALREADY_EXISTS', {skillName: 'outline', descriptor: {key: 'error.skill.already_exists', params: {skill_name: 'outline'}}})});
        const renderer = await render();
        await act(async () => {
            rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-display-name').preference.onChange('Outline');
            rowPropsOf(renderer.root, PreferenceLongTextBoxRow, 'skill-form-description').preference.onChange('描述');
        });
        await flush();
        await press(renderer.root, 'skill-form-create');

        expect(mockCreateSkillDoc).toHaveBeenCalledTimes(1);
        const submit = mockCreateSkillDoc.mock.calls[0]![0] as {domain: string; projectId?: string};
        expect(submit.domain).toBe('project');
        expect(submit.projectId).toBe('p1');
        expect(mockGoBack).not.toHaveBeenCalled();
        expect(String(mockShowToast.mock.calls[0]![0])).toContain(coreT({key: 'error.skill.already_exists', params: {skill_name: 'outline'}}));
        expect(has(renderer.root, 'skill-form-error')).toBe(false);
    });
});

describe('SkillFormScreen 导入模式（风格稿 1D）', () => {
    it('压缩包卡带文件名；展示名与描述按包预填；提交整包落盘且表单未改不重写 front matter；成功返回上一页', async () => {
        skillImportSlot.set(importPayload());
        mockRouteParams = {mode: 'import', fromTab: 'global'};
        const renderer = await render();

        expect(has(renderer.root, 'skill-form-zip')).toBe(true);
        expect(rowPropsOf(renderer.root, PreferenceRow, 'skill-form-zip').value).toBe('outline-skill.zip');
        expect(rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-display-name').preference.value).toBe('outline');
        expect(rowPropsOf(renderer.root, PreferenceLongTextBoxRow, 'skill-form-description').preference.value).toBe('从包里读出的描述');
        expect(rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-skill-name').preference.value).toBe('outline');

        // 按钮文案是「导入」。
        expect(capsuleButton(renderer.root, 'skill-form-import').props.accessibilityLabel).toBe(coreT({key: 'ui.common.import'}));
        await press(renderer.root, 'skill-form-import');

        expect(mockImportSkillZip).toHaveBeenCalledTimes(1);
        const importCall = mockImportSkillZip.mock.calls[0]![0] as {domain: string; bytes: Uint8Array; name: string; displayName: string; description: string};
        expect(importCall.domain).toBe('global');
        expect(importCall.name).toBe('outline');
        expect(importCall.displayName).toBe('outline');
        expect(importCall.description).toBe('从包里读出的描述');
        expect(Array.from(importCall.bytes)).toEqual([1, 2]);
        // 保留名门、技能根 join、zip 落盘与「表单值与包元数据一致就不重写 SKILL.md」的
        // 判定随 R2 进核心编排（断言对象搬家），端上只验转调参数与成功返回。
        expect(mockGoBack).toHaveBeenCalledTimes(1);
        expect(mockReplace).not.toHaveBeenCalled();
    });

    it('改了展示名（连带生成新目录名）时按新目录名与新展示名转调（目录 join 与 front matter 重写在核心）', async () => {
        skillImportSlot.set(importPayload());
        mockRouteParams = {mode: 'import', fromTab: 'global'};
        const renderer = await render();
        await act(async () => {
            rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-display-name').preference.onChange('Outline Plus');
        });
        await flush();
        await press(renderer.root, 'skill-form-import');

        const importCall = mockImportSkillZip.mock.calls[0]![0] as {name: string; displayName: string; description: string};
        expect(importCall.name).toBe('outline-plus');
        expect(importCall.displayName).toBe('Outline Plus');
        // 描述保持表单值（与包一致）：重写与否的判定随 R2 进核心编排。
        expect(importCall.description).toBe('从包里读出的描述');
        expect(mockGoBack).toHaveBeenCalledTimes(1);
    });
});

describe('SkillFormScreen 编辑模式（就地提交，风格稿 2A/2B）', () => {
    const openEdit = async (itemPatch: Partial<SkillListItem> = {}) => {
        mockRouteParams = {mode: 'edit', domain: 'global', name: 'outline'};
        mockListSkills.mockResolvedValue(completed([skillItem({displayName: '章节大纲', ...itemPatch})]));
        return render();
    };

    it('范围行在基本信息卡第一行（无分段、值行可点、显示当前范围）；技能名称行显示原目录名；标题用展示名；底部无胶囊按钮', async () => {
        const renderer = await openEdit();

        expect(has(renderer.root, 'skill-form-scope-segment')).toBe(false);
        expect(has(renderer.root, 'skill-form-scope-value')).toBe(true);
        // 独立范围卡已删；范围值行显示当前范围（全局）且可点。
        expect(has(renderer.root, 'skill-form-scope')).toBe(false);
        expect(has(renderer.root, 'skill-form-scope-header')).toBe(false);
        expect(rowPropsOf(renderer.root, PreferenceRow, 'skill-form-scope-value').value).toBe(coreT({key: 'ui.skills.domain_tag_global'}));
        expect(typeof rowPressable(renderer.root, 'skill-form-scope-value').props.onPress).toBe('function');
        expect(rowPressable(renderer.root, 'skill-form-scope-value').props.accessibilityState).toEqual({disabled: false});
        // 范围值行在展示名行之前（卡的第一行）。
        const basicIDs = orderedTestIDs(renderer.root, 'skill-form-basic');
        expect(basicIDs.indexOf('skill-form-scope-value')).toBeGreaterThan(-1);
        expect(basicIDs.indexOf('skill-form-scope-value')).toBeLessThan(basicIDs.indexOf('skill-form-display-name'));
        expect(rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-skill-name').preference.value).toBe('outline');
        // 顶栏标题 = 展示名。
        expect(headerOverrides.at(-1)?.title).toBe('章节大纲');
        // 底部无胶囊（保存按钮随 R3 移除）。
        expect(has(renderer.root, 'skill-form-capsule')).toBe(false);
        expect(has(renderer.root, 'skill-form-save')).toBe(false);
    });

    it('加载中（listSkills 挂起）整页走早退分支：只有加载视图，无任何表单行', async () => {
        mockRouteParams = {mode: 'edit', domain: 'global', name: 'outline'};
        mockListSkills.mockReturnValue(new Promise<ReturnType<typeof completed>>(() => undefined));
        const renderer = await render();

        expect(has(renderer.root, 'skill-form-state')).toBe(true);
        expect(has(renderer.root, 'skill-form-skill-name')).toBe(false);
        expect(has(renderer.root, 'skill-form-display-name')).toBe(false);
        expect(has(renderer.root, 'skill-form-description')).toBe(false);
    });

    it('edit 三行都是 commit 模式（点确定即落库，无草稿）', async () => {
        const renderer = await openEdit();

        expect(rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-display-name').preference.mode).toBe('commit');
        expect(rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-skill-name').preference.mode).toBe('commit');
        expect(rowPropsOf(renderer.root, PreferenceLongTextBoxRow, 'skill-form-description').preference.mode).toBe('commit');
    });

    it('展示名 commit：updateSkillInfo 收 {displayName}；成功后行 value 追上', async () => {
        const renderer = await openEdit({description: '旧描述'});

        await act(async () => {
            await rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-display-name').preference.onCommit('新展示名');
        });
        await flush();

        expect(mockUpdateSkillInfo).toHaveBeenCalledWith({domain: 'global', name: 'outline'}, {displayName: '新展示名'});
        expect(rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-display-name').preference.value).toBe('新展示名');

        await act(async () => {
            await rowPropsOf(renderer.root, PreferenceLongTextBoxRow, 'skill-form-description').preference.onCommit('新描述');
        });
        await flush();
        expect(mockUpdateSkillInfo).toHaveBeenLastCalledWith({domain: 'global', name: 'outline'}, {description: '新描述'});
        expect(rowPropsOf(renderer.root, PreferenceLongTextBoxRow, 'skill-form-description').preference.value).toBe('新描述');
    });

    it('名称 commit：改名走 updateSkillInfo 的 {newName}；成功后 skillName 跟进（后续提交与跳文件页都用新名）', async () => {
        const renderer = await openEdit();

        await act(async () => {
            await rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-skill-name').preference.onCommit('new-name');
        });
        await flush();

        expect(mockUpdateSkillInfo).toHaveBeenCalledWith({domain: 'global', name: 'outline'}, {newName: 'new-name'});
        expect(rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-skill-name').preference.value).toBe('new-name');

        // 展示名 commit 的 location 用的是新名（skillName 已跟进）。
        await act(async () => {
            await rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-display-name').preference.onCommit('新展示名');
        });
        await flush();
        expect(mockUpdateSkillInfo).toHaveBeenLastCalledWith({domain: 'global', name: 'new-name'}, {displayName: '新展示名'});

        // 顶栏跳文件页带新名。
        const action = headerOverrides.at(-1)!.action;
        await act(async () => {
            findElementByTestID(action, 'skill-form-open-files')!.props.onPress!();
        });
        await flush();
        expect(mockNavigate).toHaveBeenCalledWith('SkillDetail', {domain: 'global', name: 'new-name'});
    });

    it('edit 名称弹窗校验：空串拦（必填，无「留空待填」语义）、非法字符集拦', async () => {
        const renderer = await openEdit();
        const nameRow = rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-skill-name');
        expect(nameRow.validate!('')).toBe(coreT({key: 'error.skill.invalid_name.empty'}));
        expect(nameRow.validate!('Big Name')).toBe(coreT({key: 'error.skill.invalid_name.pattern'}));
        expect(nameRow.validate!('ok-name')).toBeUndefined();
    });

    it('edit 展示名弹窗校验：空 / 空白拦（error.skill.invalid_display_name）；create 模式无校验', async () => {
        const renderer = await openEdit();
        const displayRow = rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-display-name');
        expect(displayRow.validate).toBeDefined();
        expect(displayRow.validate!('')).toBe(coreT({key: 'error.skill.invalid_display_name'}));
        expect(displayRow.validate!('含 空白')).toBe(coreT({key: 'error.skill.invalid_display_name'}));
        expect(displayRow.validate!('新展示名')).toBeUndefined();

        mockRouteParams = {mode: 'create', fromTab: 'global'};
        const createRenderer = await render();
        expect(rowPropsOf(createRenderer.root, PreferenceTextRow, 'skill-form-display-name').validate).toBeUndefined();
    });

    it('名称 commit 失败（弹窗提交走真实 commit 机器）：toast「设置失败」（含核心层错误）、无行下红字、skillName 不变', async () => {
        const renderer = await openEdit();
        mockUpdateSkillInfo.mockResolvedValue({ok: false, error: new AppError('SKILL_ALREADY_EXISTS', {skillName: 'dup', descriptor: {key: 'error.skill.already_exists', params: {skill_name: 'dup'}}})});

        await submitViaDialog(renderer, 'skill-form-skill-name', 'dup');

        expect(mockUpdateSkillInfo).toHaveBeenCalledWith({domain: 'global', name: 'outline'}, {newName: 'dup'});
        // 行组件先 toast「已保存」（发起时弹），失败后 usePreferenceCommit 再 toast「设置失败」顶掉它（ToastHost 替换语义）。
        expect(mockShowToast).toHaveBeenCalledTimes(2);
        expect(String(mockShowToast.mock.calls[0]![0])).toContain(coreT({key: 'ui.common.field_saved', params: {name: coreT({key: 'ui.skills.skill_name_label'})}}));
        expect(String(mockShowToast.mock.calls.at(-1)![0])).toContain(coreT({key: 'ui.common.set_failed'}));
        expect(String(mockShowToast.mock.calls.at(-1)![0])).toContain(coreT({key: 'error.skill.already_exists', params: {skill_name: 'dup'}}));
        expect(has(renderer.root, 'skill-form-error')).toBe(false);
        expect(rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-skill-name').preference.value).toBe('outline');
        expect(mockGoBack).not.toHaveBeenCalled();
    });

    it('展示名 commit 失败：toast「设置失败」、无行下红字', async () => {
        const renderer = await openEdit();
        mockUpdateSkillInfo.mockResolvedValue({ok: false, error: new AppError('SKILL_DISPLAY_NAME_DUPLICATE', {skillName: '新展示名', descriptor: {key: 'error.skill.display_name_duplicate', params: {skill_name: '新展示名'}}})});

        await submitViaDialog(renderer, 'skill-form-display-name', '新展示名');

        expect(String(mockShowToast.mock.calls.at(-1)![0])).toContain(coreT({key: 'ui.common.set_failed'}));
        expect(String(mockShowToast.mock.calls.at(-1)![0])).toContain(coreT({key: 'error.skill.display_name_duplicate', params: {skill_name: '新展示名'}}));
        expect(has(renderer.root, 'skill-form-error')).toBe(false);
        expect(has(renderer.root, 'skill-form-display-name-error')).toBe(false);
    });

    it('顶栏动作位两按钮：跳技能文件页（external 缺角方框箭头图标）+ 删除（trash）；create/import 无动作位', async () => {
        const renderer = await openEdit();

        const action = headerOverrides.at(-1)!.action;
        expect(findElementByTestID(action, 'skill-form-open-files')).toBeTruthy();
        // 跳转按钮用新画的 external 图标（不再是 doc）。
        expect((findElementByTestID(action, 'skill-form-open-files') as unknown as {props: {line?: string}}).props.line).toBe('external');
        expect(findElementByTestID(action, 'skill-form-delete')).toBeTruthy();

        // create 模式动作位为空。
        mockRouteParams = {mode: 'create', fromTab: 'global'};
        headerOverrides.length = 0;
        await render();
        expect(headerOverrides.at(-1)?.action).toBeUndefined();
    });

    it('点「跳技能文件页」：navigate SkillDetail（带当前定位）', async () => {
        const renderer = await openEdit();

        await act(async () => {
            findElementByTestID(headerOverrides.at(-1)!.action, 'skill-form-open-files')!.props.onPress!();
        });
        await flush();

        expect(mockNavigate).toHaveBeenCalledWith('SkillDetail', {domain: 'global', name: 'outline'});
    });

    it('点「删除」：确认弹窗带 cancel + danger 确认钮；取消不删', async () => {
        const renderer = await openEdit();
        mockAppConfirm.mockResolvedValue('cancel');

        await act(async () => {
            findElementByTestID(headerOverrides.at(-1)!.action, 'skill-form-delete')!.props.onPress!();
        });
        await flush();

        const request = mockAppConfirm.mock.calls[0]![0] as {title: string; message: string; cancel: {label: string}; confirm: {label: string; danger: boolean}};
        expect(request.title).toBe(coreT({key: 'ui.skills.delete_title'}));
        expect(request.message).toContain(coreT({key: 'ui.skills.scope_hint_global'}));
        expect(request.message).toContain('「outline」');
        expect(request.cancel).toEqual({label: coreT({key: 'ui.common.cancel'})});
        expect(request.confirm).toEqual({label: coreT({key: 'ui.common.delete'}), danger: true});
        expect(mockDeleteSkill).not.toHaveBeenCalled();
        expect(mockGoBack).not.toHaveBeenCalled();
    });

    it('确认删除：deleteSkill 调用 + toast 已删除 + goBack；删除失败 toast delete_failed 留在本页', async () => {
        const renderer = await openEdit();
        mockAppConfirm.mockResolvedValue('confirm');

        await act(async () => {
            findElementByTestID(headerOverrides.at(-1)!.action, 'skill-form-delete')!.props.onPress!();
        });
        await flush();

        expect(mockDeleteSkill).toHaveBeenCalledWith({domain: 'global', name: 'outline'});
        expect(mockShowToast).toHaveBeenCalledWith(coreT({key: 'ui.common.deleted'}), {kind: 'success'});
        expect(mockGoBack).toHaveBeenCalledTimes(1);

        // 失败分支：留在本页。
        const renderer2 = await openEdit();
        mockAppConfirm.mockResolvedValue('confirm');
        mockDeleteSkill.mockResolvedValue({ok: false, error: new Error('目录被占用')});
        await act(async () => {
            findElementByTestID(headerOverrides.at(-1)!.action, 'skill-form-delete')!.props.onPress!();
        });
        await flush();

        expect(String(mockShowToast.mock.calls.at(-1)![0])).toContain(coreT({key: 'ui.common.delete_failed'}));
        expect(mockGoBack).toHaveBeenCalledTimes(1); // 仍是第一个用例的那次
        expect(renderer2).toBeDefined();
    });

    it('项目技能编辑：范围值行显示「项目 · 项目名」（原只读所属项目行并入值行）；定位带 projectId', async () => {
        mockRouteParams = {mode: 'edit', domain: 'project', name: 'outline', projectId: 'p2'};
        mockListSkills.mockResolvedValue(completed([skillItem()]));
        const renderer = await render();

        expect(has(renderer.root, 'skill-form-project-value')).toBe(false);
        expect(rowPropsOf(renderer.root, PreferenceRow, 'skill-form-scope-value').value).toBe(`项目 · 诡秘之主`);
        // 项目域定位带 projectId。
        expect(mockListSkills).toHaveBeenCalledWith({projectId: 'p2'});
    });
});

describe('SkillFormScreen 编辑态范围搬移（moveSkill）', () => {
    const openEditGlobal = async () => {
        mockRouteParams = {mode: 'edit', domain: 'global', name: 'outline'};
        mockListSkills.mockResolvedValue(completed([skillItem({displayName: '章节大纲'})]));
        return render();
    };

    it('点范围行弹目标范围选择：选项是全局 + 全部项目', async () => {
        const renderer = await openEditGlobal();
        await press(renderer.root, 'skill-form-scope-value');

        expect(has(renderer.root, 'skill-form-scope-move-option-global')).toBe(true);
        expect(has(renderer.root, 'skill-form-scope-move-option-p1')).toBe(true);
        expect(has(renderer.root, 'skill-form-scope-move-option-p2')).toBe(true);
    });

    it('选当前范围：只关弹窗，不调 moveSkill、不变范围', async () => {
        const renderer = await openEditGlobal();
        await press(renderer.root, 'skill-form-scope-value');
        await press(renderer.root, 'skill-form-scope-move-option-global');

        expect(mockMoveSkill).not.toHaveBeenCalled();
        expect(has(renderer.root, 'skill-form-scope-move-option-global')).toBe(false); // 弹窗已关
        expect(rowPropsOf(renderer.root, PreferenceRow, 'skill-form-scope-value').value).toBe(coreT({key: 'ui.skills.domain_tag_global'}));
    });

    it('选不同范围：moveSkill 参数正确；成功后值行、跳文件页与后续改名定位都跟进新范围', async () => {
        const renderer = await openEditGlobal();
        await press(renderer.root, 'skill-form-scope-value');
        await press(renderer.root, 'skill-form-scope-move-option-p1');

        expect(mockMoveSkill).toHaveBeenCalledTimes(1);
        expect(mockMoveSkill).toHaveBeenCalledWith({domain: 'global', name: 'outline'}, {domain: 'project', projectId: 'p1'});
        expect(mockShowToast).toHaveBeenCalledWith(coreT({key: 'ui.skills.moved_done'}), {kind: 'success'});
        expect(rowPropsOf(renderer.root, PreferenceRow, 'skill-form-scope-value').value).toBe(`项目 · 长夜余火`);

        // 跳文件页带新范围定位。
        await act(async () => {
            findElementByTestID(headerOverrides.at(-1)!.action, 'skill-form-open-files')!.props.onPress!();
        });
        await flush();
        expect(mockNavigate).toHaveBeenLastCalledWith('SkillDetail', {domain: 'project', name: 'outline', projectId: 'p1'});

        // 后续改名写入新位置（不会写回旧位置）。
        await act(async () => {
            await rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-skill-name').preference.onCommit('new-name');
        });
        await flush();
        expect(mockUpdateSkillInfo).toHaveBeenLastCalledWith({domain: 'project', projectId: 'p1', name: 'outline'}, {newName: 'new-name'});
    });

    it('移动期间范围行与三字段禁用（防重复点击），完成后恢复并跟进新范围', async () => {
        const renderer = await openEditGlobal();
        let resolveMove!: (r: {ok: boolean; value?: unknown}) => void;
        mockMoveSkill.mockImplementation(() => new Promise(resolve => { resolveMove = resolve; }));

        await press(renderer.root, 'skill-form-scope-value');
        await press(renderer.root, 'skill-form-scope-move-option-p1');

        // 在途：范围行宿主卸掉 onPress（禁用），三字段的 commit preference 摘掉（行禁用）。
        expect(rowPressable(renderer.root, 'skill-form-scope-value').props.onPress).toBeUndefined();
        expect(rowPressable(renderer.root, 'skill-form-scope-value').props.accessibilityState).toEqual({disabled: true});
        expect(rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-skill-name').preference).toBeUndefined();

        await act(async () => {
            resolveMove({ok: true, value: undefined});
        });
        await flush();

        expect(typeof rowPressable(renderer.root, 'skill-form-scope-value').props.onPress).toBe('function');
        expect(rowPressable(renderer.root, 'skill-form-scope-value').props.accessibilityState).toEqual({disabled: false});
        expect(rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-skill-name').preference).toBeDefined();
        expect(rowPropsOf(renderer.root, PreferenceRow, 'skill-form-scope-value').value).toBe(`项目 · 长夜余火`);
    });

    it('搬移失败（目标范围已有同名技能）：弹核心层错误文案，范围保持原值、定位不变', async () => {
        mockMoveSkill.mockResolvedValue({ok: false, error: new AppError('SKILL_ALREADY_EXISTS', {skillName: 'outline', descriptor: {key: 'error.skill.move_target_exists', params: {skill_name: 'outline'}}})});
        const renderer = await openEditGlobal();
        await press(renderer.root, 'skill-form-scope-value');
        await press(renderer.root, 'skill-form-scope-move-option-p1');

        expect(String(mockShowToast.mock.calls.at(-1)![0])).toContain(coreT({key: 'error.skill.move_target_exists', params: {skill_name: 'outline'}}));
        expect(rowPropsOf(renderer.root, PreferenceRow, 'skill-form-scope-value').value).toBe(coreT({key: 'ui.skills.domain_tag_global'}));
        // 跳文件页仍带旧定位。
        await act(async () => {
            findElementByTestID(headerOverrides.at(-1)!.action, 'skill-form-open-files')!.props.onPress!();
        });
        await flush();
        expect(mockNavigate).toHaveBeenLastCalledWith('SkillDetail', {domain: 'global', name: 'outline'});
    });
});

describe('SkillFormScreen 创建失败只 toast（不假成功）', () => {
    it('createSkillDoc 失败（保留名 / 普通错误）：toast 核心层错误、不 toast created、不返回', async () => {
        // 保留名分支（保留名门随 R2 编排住核心，create 提交撞上时核心层 AppError 带 descriptor，错误原文进 toast）。
        mockCreateSkillDoc.mockResolvedValue({ok: false, error: new AppError('SKILL_BUILTIN_NAME_RESERVED', {skillName: 'outline', descriptor: {key: 'error.skill.builtin_name_reserved', params: {skill_name: 'outline'}}})});
        let renderer = await render();
        await act(async () => {
            rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-display-name').preference.onChange('outline');
            rowPropsOf(renderer.root, PreferenceLongTextBoxRow, 'skill-form-description').preference.onChange('描述');
        });
        await flush();
        await press(renderer.root, 'skill-form-create');

        expect(mockCreateSkillDoc).toHaveBeenCalledTimes(1);
        expect(String(mockShowToast.mock.calls[0]![0])).toContain(coreT({key: 'error.skill.builtin_name_reserved', params: {skill_name: 'outline'}}));
        expect(mockShowToast).not.toHaveBeenCalledWith(coreT({key: 'ui.common.created'}), {kind: 'success'});
        expect(mockGoBack).not.toHaveBeenCalled();

        // 普通 Error 分支（FormatError 兜底取 message）。
        jest.clearAllMocks();
        mockListProjects.mockResolvedValue({ok: true, value: [{id: 'p1', name: '长夜余火'}]});
        mockCreateSkillDoc.mockResolvedValue({ok: false, error: new Error('disk full')});
        renderer = await render();
        await act(async () => {
            rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-display-name').preference.onChange('outline');
            rowPropsOf(renderer.root, PreferenceLongTextBoxRow, 'skill-form-description').preference.onChange('描述');
        });
        await flush();
        await press(renderer.root, 'skill-form-create');

        expect(String(mockShowToast.mock.calls[0]![0])).toContain('disk full');
        expect(mockGoBack).not.toHaveBeenCalled();
    });

    it('importSkillZip 失败：toast 核心层错误、不 toast created、不返回', async () => {
        skillImportSlot.set(importPayload());
        mockRouteParams = {mode: 'import', fromTab: 'global'};
        mockImportSkillZip.mockResolvedValue({ok: false, error: new Error('zip 解包失败')});
        const renderer = await render();
        await press(renderer.root, 'skill-form-import');

        expect(String(mockShowToast.mock.calls[0]![0])).toContain('zip 解包失败');
        expect(mockShowToast).not.toHaveBeenCalledWith(coreT({key: 'ui.common.created'}), {kind: 'success'});
        expect(mockGoBack).not.toHaveBeenCalled();
    });
});
