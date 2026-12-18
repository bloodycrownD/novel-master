/**
 * 会话技能面板（ui 组件层版）行为测试。
 *
 * - NOT_FOUND（技能根目录尚不存在 = 空列表）静默显示空态，不弹错误 toast；
 * - 其他错误照常 toast「加载技能失败」；
 * - 空态的「新建」文字按钮进 SkillForm 表单页（项目域、预选当前项目）；
 * - 行尾开关乐观翻转，写入失败回滚。
 *
 * 行组件（ListRow / PreferenceSwitch）不 mock，断言走 testID 与开关的 checked 状态。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import type {EffectiveSkill} from '@novel-master/core/model/skills';
import {AppError, Result} from '@novel-master/core/common';
import {treeText} from './helpers/ui-test-utils';
import {coreT} from '@/lib/utils/i18n/core';
import {fakeServices, resetFakeServices} from '../test-utils/fake-services';

const mockEffectiveSkills = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockSetDisabled = jest.fn<(...args: unknown[]) => Promise<unknown>>();

/** skills 行替身：service 走 effectiveSkills / setDisabled 两个 mock（对齐组件的 service() 消费面，spec §10.1）。 */
const mockSkillsRow = {service: () => ({
    effectiveSkills: (...args: unknown[]) => mockEffectiveSkills(...args),
    setDisabled: (...args: unknown[]) => mockSetDisabled(...args),
})};

jest.mock('@/lib/container', () => ({Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)}}));

const TOKENS = {background: '#fff', surface: '#f8f8f8', surfaceElevated: '#fff', text: '#111', textSecondary: '#666', textTertiary: '#999', border: '#ddd', borderLight: '#eee', primary: '#007aff', danger: '#f00', alwaysWhite: '#fff', radiusFull: 999, menuCornerRadius: 12, tabBarBackground: '#fff'};
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual<Record<string, unknown>>('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

const mockShowToast = jest.fn();
jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));

jest.mock('@/lib/errors/toast-message', () => {
    const legacy = {
        toastMessage: (title: string, _err: unknown) => `${title}`,
    };
    return {...legacy, ToastMessage: {toast: legacy.toastMessage}};
});

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
    useRoute: () => ({params: {projectId: 'p1'}}),
    useNavigation: () => ({navigate: mockNavigate, goBack: jest.fn()}),
    useIsFocused: () => true,
    // 面板靠 useFocusEffect 触发首次 reload；用 useEffect 语义避免每次渲染重触发
    useFocusEffect: (cb: () => void) =>
        require('react').useEffect(() => {
            cb();
        }, []),
}));

// SettingsPage 读底部安全区给滚动留白；测试里没有 SafeAreaProvider，给固定 insets。
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual<Record<string, unknown>>('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

// 顶栏覆盖：记下页面写出的覆盖内容供断言（blendWithPage / action）。
const headerOverrides: Array<Record<string, unknown> | undefined> = [];
jest.mock('@/components/context/HeaderContext', () => ({
    useStackOverrideSetter: () => (override: Record<string, unknown> | undefined) => headerOverrides.push(override),
}));

import {SkillPanelScreen} from '@/screens/skills/SkillPanelScreen';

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

async function render() {
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(<SkillPanelScreen />);
        await Promise.resolve();
        await Promise.resolve();
    });
    return renderer;
}

async function flush() {
    await act(async () => {
        for (let i = 0; i < 6; i++) {
            await Promise.resolve();
        }
    });
}

const skill = (name: string, patch: Partial<EffectiveSkill> = {}) => ({name, domain: 'global', description: '', enabled: true, valid: true, overridden: false, ...patch}) as unknown as EffectiveSkill;

beforeEach(() => {
    jest.clearAllMocks();
    headerOverrides.length = 0;
    resetFakeServices();
    fakeServices('skills', mockSkillsRow);
    // 开关写库走 Result 通道（实现解包 r.ok）：成功回 ok、失败回 err（业务失败）/ reject（infra 失败）。
    mockSetDisabled.mockResolvedValue(Result.ok(undefined));
});

describe('SkillPanelScreen 空态容错', () => {
    it('NOT_FOUND（技能根目录不存在）静默显示空态，不弹 toast', async () => {
        // 错误通道迁移后 effectiveSkills 走 Result 通道（生产侧 `!list.ok` 判定）；
        // screen 按 isAppError 判 VFS_NOT_FOUND 静默空态。
        mockEffectiveSkills.mockResolvedValue(
            Result.err(
                new AppError('VFS_NOT_FOUND', {
                    detail: 'vfs entry not found: /meta/skills',
                }),
            ),
        );

        const renderer = await render();

        expect(mockShowToast).not.toHaveBeenCalled();
        // 空态文案出现（而非报错）
        expect(treeText(renderer.root)).toContain('还没有可用技能');
    });

    it('其他错误照常 toast 加载失败', async () => {
        mockEffectiveSkills.mockRejectedValue(new Error('no such table: boom'));

        await render();

        expect(mockShowToast).toHaveBeenCalledTimes(1);
    });

    it('空态的「新建」文字按钮进 SkillForm 表单页（项目域、预选当前项目）', async () => {
        mockEffectiveSkills.mockResolvedValue(Result.ok([]));
        const renderer = await render();

        expect(has(renderer.root, 'skill-panel-state-action')).toBe(true);
        await act(async () => {
            tappable(renderer.root, 'skill-panel-state-action').props.onPress();
        });

        expect(mockNavigate).toHaveBeenCalledWith('SkillForm', {mode: 'create', fromTab: 'project', defaultProjectId: 'p1'});
    });
});

describe('SkillPanelScreen 顶栏', () => {
    it('顶栏与页面同底色，「新建」在顶栏动作位上；headerAction 行不再渲染', async () => {
        mockEffectiveSkills.mockResolvedValue(Result.ok([]));
        const renderer = await render();

        expect(has(renderer.root, 'skill-panel-header-action')).toBe(false);
        expect(headerOverrides.at(-1)?.blendWithPage).toBe(true);
        expect(headerOverrides.at(-1)?.action).toMatchObject({props: {testID: 'skill-panel-new'}});
    });
});

describe('SkillPanelScreen 行', () => {
    it('开关乐观翻转，写入失败（reject 通道）回滚并提示', async () => {
        mockEffectiveSkills.mockResolvedValue(Result.ok([skill('alpha', {description: '整理章节'})]));
        // 写入挂在手上：先看乐观翻转，再让它失败看回滚。
        let rejectWrite: (error: Error) => void = () => undefined;
        mockSetDisabled.mockReturnValue(new Promise<Result<void, AppError>>((_resolve, reject) => { rejectWrite = reject; }));
        const renderer = await render();

        expect(has(renderer.root, 'skill-panel-row-alpha')).toBe(true);
        expect(switchChecked(renderer.root, 'skill-panel-switch-alpha')).toBe(true);
        await act(async () => {
            tappable(renderer.root, 'skill-panel-switch-alpha').props.onPress();
        });
        expect(switchChecked(renderer.root, 'skill-panel-switch-alpha')).toBe(false);
        expect(mockSetDisabled).toHaveBeenCalledWith({projectId: 'p1'}, 'alpha', true);
        await act(async () => {
            rejectWrite(new Error('disk full'));
        });
        await flush();
        expect(switchChecked(renderer.root, 'skill-panel-switch-alpha')).toBe(true);
        expect(mockShowToast).toHaveBeenCalledTimes(1);
        expect(mockShowToast.mock.calls[0]![0]).toContain(coreT({key: 'ui.skills.disable_failed'}));
    });

    it('开关乐观翻转，写入失败（业务失败 Result.err 通道）同样回滚并提示', async () => {
        // 核心层业务失败沿 Result.err resolve（不 reject）：实现必须解包 r.ok 才能进 catch 回滚。
        mockEffectiveSkills.mockResolvedValue(Result.ok([skill('alpha', {description: '整理章节'})]));
        mockSetDisabled.mockResolvedValue(Result.err(new AppError('SKILL_NOT_FOUND', {skillName: 'alpha', detail: 'registry write failed'})));
        const renderer = await render();

        expect(switchChecked(renderer.root, 'skill-panel-switch-alpha')).toBe(true);
        await act(async () => {
            tappable(renderer.root, 'skill-panel-switch-alpha').props.onPress();
        });
        await flush();

        expect(mockSetDisabled).toHaveBeenCalledWith({projectId: 'p1'}, 'alpha', true);
        expect(switchChecked(renderer.root, 'skill-panel-switch-alpha')).toBe(true);
        expect(mockShowToast).toHaveBeenCalledTimes(1);
        expect(mockShowToast.mock.calls[0]![0]).toContain(coreT({key: 'ui.skills.disable_failed'}));
    });

    it('「因全局关闭而关闭」的条目开关不可拨（拨动不写库；全局启停入口在管理页全局页签）', async () => {
        mockEffectiveSkills.mockResolvedValue(Result.ok([skill('alpha', {disabled: true, disabledByGlobal: true})]));
        const renderer = await render();

        const sw = renderer.root.findAll(n => n.props && n.props.testID === 'skill-panel-switch-alpha' && n.props.accessibilityState != null)[0]!;
        expect(sw.props.accessibilityState).toEqual({checked: false, disabled: true});
        await act(async () => {
            sw.props.onPress?.();
        });
        await flush();
        expect(mockSetDisabled).not.toHaveBeenCalled();
    });

    it('仅被本项目行关闭的 global 条目开关可拨，写当前项目行', async () => {
        mockEffectiveSkills.mockResolvedValue(Result.ok([skill('alpha', {disabled: true, disabledByGlobal: false})]));
        const renderer = await render();

        expect(switchChecked(renderer.root, 'skill-panel-switch-alpha')).toBe(false);
        const sw = renderer.root.findAll(n => n.props && n.props.testID === 'skill-panel-switch-alpha' && n.props.accessibilityState != null)[0]!;
        expect(sw.props.accessibilityState).toEqual({checked: false, disabled: false});
        await act(async () => {
            sw.props.onPress();
        });
        await flush();

        expect(mockSetDisabled).toHaveBeenCalledWith({projectId: 'p1'}, 'alpha', false);
        expect(switchChecked(renderer.root, 'skill-panel-switch-alpha')).toBe(true);
    });

    it('失效行点击不进详情，失效原因进小字', async () => {
        mockEffectiveSkills.mockResolvedValue(Result.ok([skill('broken', {valid: false})]));
        const renderer = await render();

        const row = renderer.root.findAll(n => n.props && n.props.testID === 'skill-panel-row-broken')[0]!;
        expect(String(row.props.subtitle)).toContain('无效');
        await act(async () => {
            tappable(renderer.root, 'skill-panel-row-broken').props.onPress();
        });
        expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('点行跳技能详情', async () => {
        mockEffectiveSkills.mockResolvedValue(Result.ok([skill('alpha')]));
        const renderer = await render();

        await act(async () => {
            tappable(renderer.root, 'skill-panel-row-alpha').props.onPress();
        });

        expect(mockNavigate).toHaveBeenCalledWith('SkillDetail', {domain: 'global', name: 'alpha'});
    });
});
