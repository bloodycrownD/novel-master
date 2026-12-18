/**
 * 技能文件页（SkillDetailScreen）与「全部文件」页同款装配的行为测试：
 * - 标题经统一顶栏通道（useStackOverrideSetter）写入：displayName 缺省回落 name；普通态
 *   无 onBack（顶栏返回键直接退出本页）、blendWithPage（与页面同底色的统一导航栏）。
 * - 面包屑是统一的路径卡片（VfsPathCard，根一级 = 技能名），浏览器以 actionsInHost 运行
 *   （不画自己的上级行 / 批量条 / 「⋯ 更多」——普通态顶栏动作位只有「新建」）。
 * - 多选走统一多选框架（BatchMode top="stack-header"）：进入多选后顶栏换「已选 N 项」+
 *   全选、「新建」消失、返回键退出多选；底部操作胶囊有 移动/删除；SKILL.md 经
 *   isProtectedPath 拦截（不在可删范围）。
 * - 系统返回（硬件返回键 / 侧滑）三条：子目录逐级上翻、根目录放行退出；不写原生顶栏配置。
 * 文件浏览器（hook/组件）mock 掉聚焦页面装配；VfsPathCard / BatchMode / BatchActionCapsule
 * 走真实组件。浏览器多选状态机本身由 use-vfs-file-manager / vfs 族测试覆盖，这里用可切换的
 * mock 控制器驱动「进入 / 退出多选」的页面反应。
 */
import React from 'react';
import {BackHandler} from 'react-native';
import {describe, expect, it, jest, beforeEach, afterEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import type {SkillListItem} from '@novel-master/core/service/skills';

const mockListSkills = jest.fn<(...args: unknown[]) => Promise<unknown>>();

/** listSkills 返回的是 Outcome（不是 Result）：成功分支带 kind: 'completed'。 */
const completed = <T,>(value: T) => ({kind: 'completed' as const, value});

// 组件已切 registry 取件（spec §10.4）：Container.get 接 fake-services 槽，用例里按名填替身。
jest.mock('@/lib/container', () => ({Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)}}));

/** skills 行替身：vfs 给空 handle、service 走 listSkills mock（对齐组件的 vfs()/service().listSkills 消费面）。 */
const mockSkills = {vfs: () => ({}), service: () => ({listSkills: (...args: unknown[]) => mockListSkills(...args)})};

const TOKENS = {background: '#fff', surface: '#f8f8f8', text: '#111', textSecondary: '#666', textTertiary: '#999', border: '#ddd', borderLight: '#eee', primary: '#007aff', danger: '#f00', tabBarBackground: '#fff'};
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));

const mockShowToast = jest.fn();
jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));

const mockGoBack = jest.fn();
const mockSetOptions = jest.fn();
let mockRouteParams: {domain: 'global' | 'project'; name: string; projectId?: string} = {domain: 'global', name: 'skill-8f3a2c'};
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({navigate: jest.fn(), goBack: mockGoBack, isFocused: () => true, setOptions: mockSetOptions}),
    useRoute: () => ({params: mockRouteParams}),
    // 页面靠 useFocusEffect 触发首次 reload；用 useEffect 语义避免每次渲染重触发
    useFocusEffect: (cb: () => void) =>
        require('react').useEffect(() => {
            cb();
        }, []),
}));

// 标题断言载体：顶栏内容（普通态 + 多选态）经 useStackOverrideSetter 写入统一导航栏。
const headerOverrides: Array<Record<string, unknown> | undefined> = [];
jest.mock('@/components/context/HeaderContext', () => ({
    useStackOverrideSetter: () => (override: Record<string, unknown> | undefined) => headerOverrides.push(override),
}));

jest.mock('@/lib/hooks/common/useBatchBackExit', () => ({useBatchBackExit: jest.fn()}));

// SettingsPage 之外的 BatchMode 读底部安全区；测试里没有 SafeAreaProvider，给固定 insets。
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual<Record<string, unknown>>('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

jest.mock('@/ui/list-card/ListStateView', () => ({ListStateView: () => null}));

// ---- 可切换状态的浏览器控制器 mock：驱动「进入 / 退出多选」与「子目录 / 根目录」。----

type MockRow = {path: string; kind: 'file' | 'dir'; name: string};
const mockGoUp = jest.fn();
const mockExitBatch = jest.fn();
const mockSelectAll = jest.fn();
const mockBatchMove = jest.fn();
const mockBatchRemove = jest.fn();
const mockMoreSelect = jest.fn();
const mockFmParams: Array<Record<string, unknown>> = [];
const mockFmState: {batchActive: boolean; selectedCount: number; canGoUp: boolean; rows: MockRow[]} = {batchActive: false, selectedCount: 0, canGoUp: false, rows: []};
let mockForceRender: () => void = () => undefined;

function mockBuildFm() {
    const rows = mockFmState.rows;
    const toolbar = {moreMenu: {visible: false, open: jest.fn(), close: jest.fn(), onSelect: mockMoreSelect, items: []}};
    return {
        rows,
        loading: false,
        currentPath: '/meta/skills/skill-8f3a2c',
        pathText: '/',
        crumbs: mockFmState.canGoUp ? [{label: 'sub', path: '/meta/skills/skill-8f3a2c/sub'}] : [],
        goTo: jest.fn(),
        canGoUp: mockFmState.canGoUp,
        readOnly: false,
        hasWorkplace: false,
        rootPath: '/meta/skills/skill-8f3a2c',
        batch: {active: mockFmState.batchActive, selectedCount: mockFmState.selectedCount, allSelected: false, exit: mockExitBatch, toggle: jest.fn(), selectAll: mockSelectAll, longPress: jest.fn(), isSelected: (path: string) => rows[0] != null && path === rows[0].path, setMovePickerOpen: jest.fn()},
        toolbar,
        transfer: null,
        menuPath: null,
        menuRow: undefined,
        onOpenFileHistory: null,
        importSheetTarget: null,
        dirRuleOpen: false,
        dirRuleInitial: undefined,
        prompt: null,
        confirm: null,
        movePickerBlockedPaths: [],
        pull: undefined,
        push: undefined,
        handle: {canGoUp: () => mockFmState.canGoUp, goUp: mockGoUp, reload: jest.fn(), toolbar, batch: {active: mockFmState.batchActive, count: mockFmState.selectedCount, canMove: mockFmState.selectedCount > 0, allSelected: false, move: mockBatchMove, remove: mockBatchRemove, selectAll: mockSelectAll, exit: mockExitBatch}},
        actions: {},
    };
}

jest.mock('@/lib/hooks/vfs/useVfsFileManager', () => ({
    useVfsFileManager: (params: Record<string, unknown>) => {
        mockFmParams.push(params);
        const force = require('react').useState(0)[1];
        mockForceRender = () => force((n: number) => n + 1);
        return mockBuildFm();
    },
}));

import {fakeServices, resetFakeServices} from '../test-utils/fake-services';

import {SkillDetailScreen} from '@/screens/skills/SkillDetailScreen';
import {VfsPathCard} from '@/ui/vfs-file-manager/VfsPathCard';
import {coreT} from '@/lib/utils/i18n/core';

const SKILL_ROOT = '/meta/skills/skill-8f3a2c';

const skillItem = (patch: Partial<SkillListItem> = {}) => ({name: 'skill-8f3a2c', description: '', valid: true, files: [], ...patch}) as unknown as SkillListItem;

/** 最后一次写入的 header override（cleanup 写 undefined 的忽略掉）。 */
function lastOverride(): Record<string, unknown> | undefined {
    const writes = headerOverrides.map(value => value).filter(value => value != null);
    return writes[writes.length - 1];
}

const capturedVfsManagerProps: Array<Record<string, unknown>> = [];
// 组件 mock 掉，但 VfsBatchBridge（同一模块导出的接线单源）用真实现——
// 胶囊动作断言（移动/删除、置灰）测的是桥本体。
jest.mock('@/components/vfs/VfsFileManager', () => {
    const actual = jest.requireActual('@/components/vfs/VfsFileManager') as Record<string, unknown>;
    return {
        ...actual,
        VfsFileManager: (props: Record<string, unknown>) => {
            capturedVfsManagerProps.push(props);
            return null;
        },
    };
});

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
        renderer = TestRenderer.create(<SkillDetailScreen />);
        await Promise.resolve();
        await Promise.resolve();
    });
    await flush();
    return renderer;
}

/** 进入 / 退出多选：翻转 mock 控制器的批量态并触发重渲染。 */
async function setBatchActive(active: boolean, selectedCount: number) {
    mockFmState.batchActive = active;
    mockFmState.selectedCount = selectedCount;
    await act(async () => {
        mockForceRender();
    });
    await flush();
}

beforeEach(() => {
    jest.clearAllMocks();
    resetFakeServices();
    fakeServices('skills', mockSkills);
    fakeServices('vfsService', {});
    capturedVfsManagerProps.length = 0;
    mockFmParams.length = 0;
    headerOverrides.length = 0;
    mockFmState.batchActive = false;
    mockFmState.selectedCount = 0;
    mockFmState.canGoUp = false;
    mockFmState.rows = [{path: `${SKILL_ROOT}/a.md`, kind: 'file', name: 'a.md'}];
    mockRouteParams = {domain: 'global', name: 'skill-8f3a2c'};
    mockListSkills.mockResolvedValue(completed([]));
});

describe('SkillDetailScreen 标题与统一导航栏', () => {
    it('标题显示 displayName（迁移后 name 是随机编号，详情与管理页心智一致）', async () => {
        mockListSkills.mockResolvedValue(completed([skillItem({displayName: '润色大师'})]));
        const renderer = await render();

        expect(lastOverride()?.title).toBe('润色大师');
        expect(renderer.root).toBeTruthy();
    });

    it('displayName 缺省回落 name', async () => {
        mockListSkills.mockResolvedValue(completed([skillItem({displayName: null})]));
        const renderer = await render();

        expect(lastOverride()?.title).toBe('skill-8f3a2c');
        expect(renderer.root).toBeTruthy();
    });

    it('project 域同样显示 displayName，且按项目域拉清单', async () => {
        mockRouteParams = {domain: 'project', name: 'skill-8f3a2c', projectId: 'p1'};
        mockListSkills.mockResolvedValue(completed([skillItem({displayName: '润色大师'})]));
        const renderer = await render();

        expect(mockListSkills).toHaveBeenCalledWith({projectId: 'p1'});
        expect(lastOverride()?.title).toBe('润色大师');
        expect(renderer.root).toBeTruthy();
    });

    it('顶栏走统一导航栏的 blend 口径（与页面同底色），不写系统原生顶栏配置', async () => {
        mockListSkills.mockResolvedValue(completed([skillItem({displayName: '润色大师'})]));
        const renderer = await render();

        expect(lastOverride()?.blendWithPage).toBe(true);
        // 原生顶栏配置通道（navigation.setOptions，旧版经 syncGestureEnabled 写）不再使用。
        expect(mockSetOptions).not.toHaveBeenCalled();
        expect(renderer.root).toBeTruthy();
    });

    it('顶栏返回键直接退出本页：普通态 override 不接管 onBack（回落栈默认 goBack）', async () => {
        mockListSkills.mockResolvedValue(completed([skillItem()]));
        const renderer = await render();

        expect(lastOverride()?.onBack).toBeUndefined();
        expect(renderer.root).toBeTruthy();
    });
});

describe('SkillDetailScreen 面包屑与浏览器形态（与「全部文件」页同款）', () => {
    it('面包屑是统一的路径卡片 VfsPathCard：根一级是技能展示名，常驻列表上方', async () => {
        mockListSkills.mockResolvedValue(completed([skillItem({displayName: '润色大师'})]));
        const renderer = await render();

        const card = renderer.root.findByType(VfsPathCard);
        expect(card.props.rootLabel).toBe('润色大师');
        expect(card.props.crumbs).toEqual([]);
        expect(renderer.root.findByProps({testID: 'vfs-path-card-root'}).props.children).toBe('润色大师');
    });

    it('浏览器以 actionsInHost 运行：不画自己的上级行 / 批量条 / 「⋯ 更多」', async () => {
        mockListSkills.mockResolvedValue(completed([skillItem()]));
        const renderer = await render();

        expect(capturedVfsManagerProps.length).toBeGreaterThan(0);
        expect(capturedVfsManagerProps.every(props => props.actionsInHost === true)).toBe(true);
        expect(renderer.root).toBeTruthy();
    });
});

describe('SkillDetailScreen 顶栏动作位只有「新建」（普通态不设「更多」）', () => {
    it('动作位是「新建」浮窗菜单：锚点是 plus-square 按钮，两项派发给浏览器的 more 通道', async () => {
        mockListSkills.mockResolvedValue(completed([skillItem()]));
        const renderer = await render();

        const action = lastOverride()?.action as {props?: Record<string, unknown>} | undefined;
        expect(action?.props).toMatchObject({testID: 'skill-detail-create-menu'});
        expect(action?.props?.children).toMatchObject({props: {testID: 'skill-detail-create', line: 'plus-square'}});
        await act(async () => {
            (action?.props?.items as Array<{onPress: () => void}>)[0]!.onPress();
        });
        expect(mockMoreSelect).toHaveBeenCalledWith('create-directory');
    });
});

describe('SkillDetailScreen 统一多选框架（BatchMode）', () => {
    it('进入多选后顶栏换「已选 N 项」+ 全选、「新建」消失；返回键退出多选', async () => {
        mockListSkills.mockResolvedValue(completed([skillItem({displayName: '润色大师'})]));
        const renderer = await render();
        expect(lastOverride()?.action).toMatchObject({props: {testID: 'skill-detail-create-menu'}});

        await setBatchActive(true, 1);

        expect(lastOverride()?.title).toBe(coreT({key: 'ui.common.selected_count', params: {count: '1'}}));
        expect(typeof lastOverride()?.onBack).toBe('function');
        expect(lastOverride()?.action).toMatchObject({props: {testID: 'skill-detail-batch-select-all'}});
        await act(async () => {
            (lastOverride()!.onBack as () => void)();
        });
        expect(mockExitBatch).toHaveBeenCalledTimes(1);

        await setBatchActive(false, 0);
        expect(lastOverride()?.title).toBe('润色大师');
        expect(lastOverride()?.action).toMatchObject({props: {testID: 'skill-detail-create-menu'}});
    });

    it('底部操作胶囊有 移动/删除：勾选项可点、动作派发给浏览器句柄；没选中时置灰', async () => {
        mockListSkills.mockResolvedValue(completed([skillItem()]));
        const renderer = await render();

        await setBatchActive(true, 0);
        // 没选中：操作项置灰（disabled 卸掉 onPress，所以按 testID 找、不看回调）。
        const moveDisabled = renderer.root.find(node => node.props.testID === 'skill-detail-batch-move');
        expect(moveDisabled.props.accessibilityState).toEqual({disabled: true});
        const deleteDisabled = renderer.root.find(node => node.props.testID === 'skill-detail-batch-delete');
        expect(deleteDisabled.props.accessibilityState).toEqual({disabled: true});

        await setBatchActive(true, 1);
        const move = renderer.root.findAll(node => node.props.testID === 'skill-detail-batch-move' && typeof node.props.onPress === 'function')[0]!;
        const remove = renderer.root.findAll(node => node.props.testID === 'skill-detail-batch-delete' && typeof node.props.onPress === 'function')[0]!;
        expect(move.props.accessibilityState).toEqual({disabled: false});
        expect(remove.props.accessibilityState).toEqual({disabled: false});
        await act(async () => {
            move.props.onPress();
        });
        expect(mockBatchMove).toHaveBeenCalledTimes(1);
        await act(async () => {
            remove.props.onPress();
        });
        expect(mockBatchRemove).toHaveBeenCalledTimes(1);
        expect(renderer.root.findByProps({testID: 'skill-detail-batch-capsule'})).toBeTruthy();
    });

    it('SKILL.md 不在可删范围：入口文件经 isProtectedPath 拦截，其余文件不拦', async () => {
        mockListSkills.mockResolvedValue(completed([skillItem()]));
        const renderer = await render();

        const isProtectedPath = mockFmParams[mockFmParams.length - 1]!.isProtectedPath as (path: string) => string | null;
        expect(isProtectedPath(`${SKILL_ROOT}/SKILL.md`)).toBe(coreT({key: 'ui.skills.entry_protected_mobile'}));
        expect(isProtectedPath(`${SKILL_ROOT}/其他.md`)).toBeNull();
    });
});

describe('SkillDetailScreen 系统返回三条（硬件返回键 / 侧滑）', () => {
    let backHandler: (() => boolean | null | undefined) | null = null;
    let addSpy: jest.SpiedFunction<typeof BackHandler.addEventListener>;

    beforeEach(() => {
        backHandler = null;
        addSpy = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
            backHandler = handler;
            return {remove: () => undefined};
        });
    });

    afterEach(() => {
        addSpy.mockRestore();
    });

    it('子目录时逐级上翻（消费事件），根目录放行（退出本页）', async () => {
        mockListSkills.mockResolvedValue(completed([skillItem()]));
        await render();
        expect(backHandler).not.toBeNull();

        // 子目录：canGoUp=true → 消费事件并上翻。
        mockFmState.canGoUp = true;
        await act(async () => {
            mockForceRender();
        });
        await flush();
        expect(backHandler!()).toBe(true);
        expect(mockGoUp).toHaveBeenCalledTimes(1);

        // 根目录：放行（返回 false → 原生 pop 退出本页）。
        mockFmState.canGoUp = false;
        await act(async () => {
            mockForceRender();
        });
        await flush();
        expect(backHandler!()).toBe(false);
        expect(mockGoUp).toHaveBeenCalledTimes(1);
    });
});
