/**
 * SkillFormScreen（技能表单页）行为测试（风格稿 skill-forms 1A/1B/1D/2A/2B）：
 * - 范围按来源页签默认；切到项目出现「所属项目」行；带 defaultProjectId 预选但仍可换；
 * - 底部胶囊主按钮的置灰条件（展示名/描述必填、名称非法、导入未带包、编辑无改动）；
 * - 名称自动生成（suggestSkillName）与纯中文非法时就地报错（inline error，不弹系统框）；
 * - 导入模式：压缩包卡带文件名、展示名/描述按包预填；创建落盘走查重 + replace 进详情；
 * - 编辑模式：范围/技能名称只读；保存只提交变更字段，成功后退出。
 *
 * 行组件（PreferenceRow 家族）不 mock：输入类行是草稿模式，断言走行实例的
 * preference.value / preference.onChange（弹窗内的输入行为由行组件自己的套件覆盖）。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import type {SkillListItem} from '@novel-master/core/skills';
import {skillImportSlot, type SkillImportPayload} from '@/lib/hooks/skills/skill-import-callback';
import {coreT} from '@/i18n/core';
import {PreferenceSegmentRow} from '@/ui/preference-row/PreferenceSegmentRow';
import {PreferenceTextRow} from '@/ui/preference-row/PreferenceTextRow';
import {PreferenceLongTextBoxRow} from '@/ui/preference-row/PreferenceLongTextBoxRow';
import {PreferencePickerRow} from '@/ui/preference-row/PreferencePickerRow';
import {PreferenceRow} from '@/ui/preference-row/PreferenceRow';

const mockListSkills = jest.fn();
const mockListProjects = jest.fn();
const mockWriteSkillFile = jest.fn();
const mockUpdateSkillInfo = jest.fn();
const mockAssertReserved = jest.fn();
const mockVfsImport = jest.fn();

/** listSkills 返回的是 Outcome（不是 Result）：成功分支带 kind: 'completed'。 */
const completed = <T,>(value: T) => ({kind: 'completed' as const, value});

jest.mock('@/lib/service/services', () => ({
    Services: {get: () => ({skills: {
        projects: {list: (...args: unknown[]) => mockListProjects(...args)},
        service: () => ({
            listSkills: (...args: unknown[]) => mockListSkills(...args),
            writeSkillFile: (...args: unknown[]) => mockWriteSkillFile(...args),
            updateSkillInfo: (...args: unknown[]) => mockUpdateSkillInfo(...args),
            assertSkillNameNotReservedForCreate: (...args: unknown[]) => mockAssertReserved(...args),
        }),
        vfsIo: {import: (...args: unknown[]) => mockVfsImport(...args)},
    }})},
}));

jest.mock('@/lib/service/files/files.service', () => ({FilesService: {pickBytes: jest.fn(), sessionSaveFile: jest.fn()}}));

const TOKENS = {background: '#fff', surface: '#f8f8f8', surfaceVariant: '#eee', text: '#111', textSecondary: '#666', textTertiary: '#999', border: '#ddd', borderLight: '#eee', primary: '#007aff', danger: '#f00', alwaysWhite: '#fff', fieldCornerRadius: 10, tabBarBackground: '#fff'};
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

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

/** 带该 testID 的行实例 props（输入类行经 preference 草稿读写）。 */
function rowPropsOf<T extends {testID: string}>(root: TestRenderer.ReactTestInstance, type: React.ComponentType<T>, testID: string): T {
    const nodes = root.findAll(n => n.type === type && n.props.testID === testID);
    expect(nodes.length).toBeGreaterThanOrEqual(1);
    return nodes[0]!.props as unknown as T;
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
    mockRouteParams = {mode: 'create', fromTab: 'global'};
    mockListProjects.mockResolvedValue([{id: 'p1', name: '长夜余火'}, {id: 'p2', name: '诡秘之主'}]);
    mockListSkills.mockResolvedValue(completed([]));
    mockWriteSkillFile.mockResolvedValue({version: 1});
    mockUpdateSkillInfo.mockResolvedValue(undefined);
    mockAssertReserved.mockResolvedValue({ok: true, value: undefined});
    mockVfsImport.mockResolvedValue({ok: true, value: undefined});
});

describe('SkillFormScreen 范围卡（风格稿 1A/1B）', () => {
    it('从全局页签进入范围默认全局，没有所属项目行；切到项目出现所属项目行', async () => {
        mockRouteParams = {mode: 'create', fromTab: 'global'};
        const renderer = await render();

        expect(has(renderer.root, 'skill-form-scope-segment')).toBe(true);
        expect(has(renderer.root, 'skill-form-project')).toBe(false);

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
    it('技能名称行随展示名自动生成；纯中文生成空串时就地报错并置灰（不弹系统框）', async () => {
        const renderer = await render();

        // 展示名空：按钮置灰，技能名称行是占位文案。
        expect(capsuleButton(renderer.root, 'skill-form-create').props.accessibilityState).toEqual({disabled: true});

        const nameRow = rowPropsOf(renderer.root, PreferenceRow, 'skill-form-skill-name');
        expect(nameRow.value).toBe(coreT({key: 'ui.skills.name_generated_hint'}));

        const display = rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-display-name');
        await act(async () => {
            display.preference.onChange('章节大纲');
        });
        await flush();

        // 纯中文 → 目录名空串 → inline 报错 + 按钮仍置灰（就地报错，无系统弹窗）。
        expect(has(renderer.root, 'skill-form-error')).toBe(true);
        expect(capsuleButton(renderer.root, 'skill-form-create').props.accessibilityState).toEqual({disabled: true});

        await act(async () => {
            rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-display-name').preference.onChange('Chapter Outline');
        });
        await flush();

        expect(rowPropsOf(renderer.root, PreferenceRow, 'skill-form-skill-name').value).toBe('chapter-outline');
        expect(has(renderer.root, 'skill-form-error')).toBe(false);
    });

    it('展示名与描述都填好后按钮才可用；提交走查重 + 落盘 + replace 进详情', async () => {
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

        expect(mockListSkills).toHaveBeenCalledWith('global');
        expect(mockWriteSkillFile).toHaveBeenCalledTimes(1);
        const write = mockWriteSkillFile.mock.calls[0]![0] as {domain: string; name: string; path: string; content: string};
        expect(write.domain).toBe('global');
        expect(write.name).toBe('chapter-outline');
        expect(write.path).toBe('SKILL.md');
        // 展示名与目录名不同：front matter 补 displayName 字段。
        expect(write.content).toContain('displayName');
        expect(mockReplace).toHaveBeenCalledWith('SkillDetail', {domain: 'global', name: 'chapter-outline'});
    });

    it('展示名与目录名相同时不写 displayName 字段', async () => {
        const renderer = await render();
        await act(async () => {
            rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-display-name').preference.onChange('outline');
            rowPropsOf(renderer.root, PreferenceLongTextBoxRow, 'skill-form-description').preference.onChange('描述');
        });
        await flush();
        await press(renderer.root, 'skill-form-create');

        const write = mockWriteSkillFile.mock.calls[0]![0] as {content: string};
        expect(write.content).not.toContain('displayName');
    });

    it('项目域提交查重按项目清单；目标域重名时就地报错不落盘', async () => {
        mockRouteParams = {mode: 'create', fromTab: 'project'};
        mockListSkills.mockImplementation(async (scope: unknown) => {
            if (scope === 'global') {
                return completed([]);
            }
            return completed([skillItem({name: 'outline'})]);
        });
        const renderer = await render();
        await act(async () => {
            rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-display-name').preference.onChange('Outline');
            rowPropsOf(renderer.root, PreferenceLongTextBoxRow, 'skill-form-description').preference.onChange('描述');
        });
        await flush();
        await press(renderer.root, 'skill-form-create');

        expect(mockListSkills).toHaveBeenCalledWith({projectId: 'p1'});
        expect(mockWriteSkillFile).not.toHaveBeenCalled();
        expect(mockReplace).not.toHaveBeenCalled();
        expect(has(renderer.root, 'skill-form-error')).toBe(true);
    });
});

describe('SkillFormScreen 导入模式（风格稿 1D）', () => {
    it('压缩包卡带文件名；展示名与描述按包预填；提交整包落盘且表单未改不重写 front matter', async () => {
        skillImportSlot.set(importPayload());
        mockRouteParams = {mode: 'import', fromTab: 'global'};
        const renderer = await render();

        expect(has(renderer.root, 'skill-form-zip')).toBe(true);
        expect(rowPropsOf(renderer.root, PreferenceRow, 'skill-form-zip').value).toBe('outline-skill.zip');
        expect(rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-display-name').preference.value).toBe('outline');
        expect(rowPropsOf(renderer.root, PreferenceLongTextBoxRow, 'skill-form-description').preference.value).toBe('从包里读出的描述');
        expect(rowPropsOf(renderer.root, PreferenceRow, 'skill-form-skill-name').value).toBe('outline');

        // 按钮文案是「导入」。
        expect(capsuleButton(renderer.root, 'skill-form-import').props.accessibilityLabel).toBe(coreT({key: 'ui.common.import'}));
        await press(renderer.root, 'skill-form-import');

        expect(mockAssertReserved).toHaveBeenCalledWith('global', 'outline', undefined);
        expect(mockVfsImport).toHaveBeenCalledTimes(1);
        const importCall = mockVfsImport.mock.calls[0]![0] as {format: string; targetDir: string; bytes: Uint8Array};
        expect(importCall.format).toBe('zip');
        expect(importCall.targetDir).toBe('/meta/skills/outline');
        // 表单值与包元数据一致：不重写 SKILL.md。
        expect(mockWriteSkillFile).not.toHaveBeenCalled();
        expect(mockReplace).toHaveBeenCalledWith('SkillDetail', {domain: 'global', name: 'outline'});
    });

    it('改了展示名（连带生成新目录名）时整包落新目录并重写 front matter', async () => {
        skillImportSlot.set(importPayload());
        mockRouteParams = {mode: 'import', fromTab: 'global'};
        const renderer = await render();
        await act(async () => {
            rowPropsOf(renderer.root, PreferenceTextRow, 'skill-form-display-name').preference.onChange('Outline Plus');
        });
        await flush();
        await press(renderer.root, 'skill-form-import');

        const importCall = mockVfsImport.mock.calls[0]![0] as {targetDir: string};
        expect(importCall.targetDir).toBe('/meta/skills/outline-plus');
        const write = mockWriteSkillFile.mock.calls[0]![0] as {name: string; content: string};
        expect(write.name).toBe('outline-plus');
        expect(write.content).toContain('outline-plus');
        expect(write.content).toContain('displayName');
        expect(write.content).not.toContain('从包里读出的描述不被写入');
    });
});

describe('SkillFormScreen 编辑模式（风格稿 2A/2B）', () => {
    it('范围卡只读无分段；技能名称行只读显示原目录名；标题用展示名', async () => {
        mockRouteParams = {mode: 'edit', domain: 'global', name: 'outline'};
        mockListSkills.mockResolvedValue(completed([skillItem({displayName: '章节大纲'})]));
        const renderer = await render();

        expect(has(renderer.root, 'skill-form-scope-segment')).toBe(false);
        expect(has(renderer.root, 'skill-form-scope-value')).toBe(true);
        expect(rowPropsOf(renderer.root, PreferenceRow, 'skill-form-skill-name').value).toBe('outline');
        // 顶栏标题 = 展示名。
        expect(headerOverrides.at(-1)?.title).toBe('章节大纲');
        // 按钮是「保存」。
        expect(has(renderer.root, 'skill-form-save')).toBe(true);
    });

    it('无改动保存置灰；改描述后可保存，只提交变更字段并退出', async () => {
        mockRouteParams = {mode: 'edit', domain: 'global', name: 'outline'};
        mockListSkills.mockResolvedValue(completed([skillItem({displayName: '章节大纲', description: '旧描述'})]));
        const renderer = await render();

        expect(capsuleButton(renderer.root, 'skill-form-save').props.accessibilityState).toEqual({disabled: true});

        await act(async () => {
            rowPropsOf(renderer.root, PreferenceLongTextBoxRow, 'skill-form-description').preference.onChange('新描述');
        });
        await flush();
        expect(capsuleButton(renderer.root, 'skill-form-save').props.accessibilityState).toEqual({disabled: false});

        await press(renderer.root, 'skill-form-save');

        expect(mockUpdateSkillInfo).toHaveBeenCalledTimes(1);
        expect(mockUpdateSkillInfo).toHaveBeenCalledWith({domain: 'global', name: 'outline'}, {description: '新描述'});
        expect(mockGoBack).toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenCalledWith(coreT({key: 'ui.skills.info_saved'}), {kind: 'success'});
    });

    it('项目技能编辑：范围卡多一行只读的所属项目', async () => {
        mockRouteParams = {mode: 'edit', domain: 'project', name: 'outline', projectId: 'p2'};
        mockListSkills.mockResolvedValue(completed([skillItem()]));
        const renderer = await render();

        expect(has(renderer.root, 'skill-form-project-value')).toBe(true);
        expect(rowPropsOf(renderer.root, PreferenceRow, 'skill-form-project-value').value).toBe('诡秘之主');
        // 项目域查重/编辑定位带 projectId。
        expect(mockListSkills).toHaveBeenCalledWith({projectId: 'p2'});
    });
});
