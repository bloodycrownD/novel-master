import React from 'react';
import {describe, expect, it, jest, beforeEach, afterEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {fakeServices} from '../test-utils/fake-services';
// 对象装配改道（原核心包出口单例 VfsParts / WorkplaceOpsService 随「两端不引核心包
// 实例」退役；原工厂函数 createVfsRepository / createUserVfsTurnRepository 随仓储
// 改类内取值属性退役）：零件/规则成员经核心登记表行取，仓储/服务走零参类。
import {CoreServices} from '@novel-master/core/registry';
import {VfsRepository} from '@/lib/repository/vfs/impl/vfs.repository';
import {VfsListManager} from '@/lib/service/vfs/impl/vfs-list.service';
import {UserVfsTurnRepository} from '@/lib/repository/vfs/impl/user-vfs-turn.repository';
import {VfsEntryManager} from '@/lib/service/vfs/impl/vfs-entry.service';
import {UserVfsTurnManager} from '@/lib/service/vfs/impl/user-vfs-turn.service';

const mockShowToast = jest.fn();

jest.mock('@react-navigation/native', () => ({
    useFocusEffect: () => undefined,
    useIsFocused: () => true,
    // navigation-container-ref（「移动」入口的编程式导航）经本模块取工厂，给个空 ref。
    createNavigationContainerRef: () => ({current: null}),
}));

jest.mock('../src/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            background: '#000',
            surface: '#111',
            surfaceElevated: '#111',
            border: '#222',
            borderLight: '#222',
            text: '#fff',
            textSecondary: '#ccc',
            textTertiary: '#777',
            primary: '#08f',
            danger: '#f00',
        },
    }),
}));

// ui/badge 的 Badge 走 ui/theme/ThemeContext 取色（不经 ThemeProvider 壳），单独 mock。
jest.mock('../src/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            background: '#000',
            surface: '#111',
            surfaceElevated: '#111',
            border: '#222',
            borderLight: '#222',
            text: '#fff',
            textSecondary: '#ccc',
            textTertiary: '#777',
            primary: '#08f',
            danger: '#f00',
        },
    }),
}))

jest.mock('../src/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            background: '#000',
            surface: '#111',
            surfaceElevated: '#111',
            border: '#222',
            borderLight: '#222',
            text: '#fff',
            textSecondary: '#ccc',
            textTertiary: '#777',
            primary: '#08f',
            danger: '#f00',
        },
    }),
}));

// Step 9 过渡：三个 VFS 图标正从 TabIcons 迁往 ui/vfs-file-manager/VfsIcons，
// VfsFileManager 未切完 import 前会拿到 undefined 组件；补齐导出让渲染不中断
// （迁移完成后本垫片自动失效，可删）。
jest.mock('../src/ui/icons/TabIcons', () => ({
    ...jest.requireActual('../src/ui/icons/TabIcons'),
    ParentDirIcon: () => null,
    SyncPullIcon: () => null,
    SyncPushIcon: () => null,
}));

let capturedDismissOverlays: (() => void) | undefined;

jest.mock('@/lib/hooks/common/useDismissOverlaysOnBlur', () => ({
    useDismissOverlaysOnBlur: (dismiss: () => void) => {
        capturedDismissOverlays = dismiss;
    },
}));

jest.mock('@/ui/toast/toast-context', () => ({
    useToast: () => ({showToast: mockShowToast}),
}));

/**
 * toastMessage 用真实现：错误文案已迁 messageKey/catalog（VfsSingleFileError
 * 退役后 err.message 是英文 desc），`err.message` 直拼的假实现会和生产的
 * formatError 渲染分叉。
 */
jest.mock('@/lib/errors/toast-message', () =>
    jest.requireActual('@/lib/errors/toast-message'),
);

type CapturedSheet = {
    onSelect: (action: string) => void;
    items: {action: string; label?: string}[];
};

/**
 * jest.mock 工厂里的 jest.fn() 没有签名，断言时按 any 收口
 * （直接 cast 成 jest.Mock 会把 mockResolvedValue 的入参推成 never）。
 */
function mockFn(fn: unknown) {
    return fn as jest.Mock<(...args: any[]) => any>;
}

// 行菜单项的断言落在真实渲染结果上（锚定浮窗菜单），不需要 paper 的 Menu 替身。
jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
    SafeAreaProvider: ({children}: {children: React.ReactNode}) => children,
}));

let capturedMoreMenuOnSelect: ((action: string) => void) | undefined;
let capturedDirRuleOnSave: ((input: unknown) => Promise<void>) | undefined;
/** more 菜单 / 其「导入形式」子列表的 items 与 onSelect（行菜单是浮窗卡片、导入形式走 ChoiceDialog，都不经 sheet 捕获）。 */
let capturedMoreMenu: CapturedSheet | undefined;
let capturedImportSheet: CapturedSheet | undefined;

jest.mock('../src/ui/sheet/BottomSheetMenu', () => ({
    // 与真组件同构：某项 subMenu.visible 为 true 时整张切到子列表（导入形式选择）。
    // 行菜单本身已是锚定 Menu（VfsRow 渲染），这里只剩 more 菜单与「导入形式」两张 sheet：
    // more 菜单含 create-file、导入形式含 file/zip，action 特征互斥。
    BottomSheetMenu: ({
        visible,
        onSelect,
        items,
    }: {
        visible: boolean;
        onSelect: (action: string) => void;
        onClose: () => void;
        items: {action: string; label?: string; subMenu?: {visible: boolean; items: {action: string; label?: string}[]; onSelect: (action: string) => void; onClose: () => void}}[];
    }) => {
        const opened = (items ?? []).find(item => item.subMenu?.visible)?.subMenu;
        const activeItems = opened != null ? opened.items : items ?? [];
        const activeOnSelect = opened != null ? opened.onSelect : onSelect;
        const actions = activeItems.map(item => item.action);
        if (visible && actions.some(a => a === 'create-file')) {
            capturedMoreMenu = {onSelect: activeOnSelect, items: activeItems};
            capturedMoreMenuOnSelect = activeOnSelect;
        }
        if (visible && actions.some(a => a === 'file' || a === 'zip')) {
            capturedImportSheet = {onSelect: activeOnSelect, items: activeItems};
        }
        return null;
    },
}));

jest.mock('../src/components/vfs/DirectoryRuleSheet', () => ({
    DirectoryRuleSheet: ({
        visible,
        onSave,
    }: {
        visible: boolean;
        onSave: (input: unknown) => Promise<void>;
    }) => {
        if (visible) {
            capturedDirRuleOnSave = onSave;
        }
        return null;
    },
}));

/** 确认弹窗（ConfirmDialog）：visible 期间捕获最近一次请求（导入覆盖确认等）。 */
type CapturedConfirm = {
    title: string;
    message?: string;
    confirmLabel?: string;
    danger?: boolean;
    onConfirm: () => void;
    onCancel: () => void;
};
let capturedConfirm: CapturedConfirm | undefined;

jest.mock('../src/ui/dialog/ConfirmDialog', () => ({
    ConfirmDialog: (props: {visible: boolean} & Record<string, unknown>) => {
        capturedConfirm = props.visible ? (props as unknown as CapturedConfirm) : undefined;
        return null;
    },
}));

/** 行菜单「导入」的导入形式选项弹窗（ChoiceDialog）：visible 期间捕获三项。 */
type CapturedChoice = {title: string; onDismiss: () => void; items: {label: string; line: string; testID?: string; onPress: () => void}[]};
let capturedImportChoice: CapturedChoice | undefined;

jest.mock('../src/ui/dialog/ChoiceDialog', () => ({
    ChoiceDialog: (props: {visible: boolean} & Record<string, unknown>) => {
        capturedImportChoice = props.visible ? (props as unknown as CapturedChoice) : undefined;
        return null;
    },
}));

// vfs 三个子 hook 已切登记行（vfsApi 槽承接导入导出的系统 UI 与 core 调用断言）。
const mockPickImportBytes = jest.fn();
const mockImportBytes = jest.fn();
const mockExportBytes = jest.fn();
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));
fakeServices('files', {unifiedToolTurnEnabled: () => false});
fakeServices('vfsApi', {refreshRuleSnapshot: async () => ({ok: true as const, value: undefined}), pickImportBytes: mockPickImportBytes, importBytes: mockImportBytes, exportBytes: mockExportBytes, inclusionModeLabel: mode => CoreServices.get('workplaceOpsService').inclusionModeLabel(mode), nextInclusionMode: mode => CoreServices.get('workplaceOpsService').nextInclusionMode(mode), validateEntryName: name => CoreServices.get('vfsService').validateEntryName(name), formatErrorForUser: (error: unknown) => CoreServices.get('vfsService').formatErrorForUser(error)});
// vfs 仓储链的 core 触点走核心登记表行：vfs 行盖同名 FAKE 造实例函数（VfsRepository /
// UserVfsTurnRepository 经取值属性现取），workplace 行随构造参数整改改实例行，盖
// FAKE_WORKPLACE 本体（登记在 FAKE_WORKPLACE 声明之后，见下）；userVfsTurn 行沿用
// 旧 harness 的 {} 替身（本套件不触其业务路径）；workplaceOps / vfsParts 是纯零件
// 常驻行，真行零装配直用。
CoreServices.register('vfs', (() => FAKE_VFS) as never);
CoreServices.register('userVfsTurnService', {} as never);
// vfsList / vfsEntries 两行真类零参构造，依赖槽（vfs / workplace / vfsRepository /
// userVfsTurnManager / userVfsTurnRepository）逐名给 FAKE 桥接或真类实例。
fakeServices('vfs', (() => FAKE_VFS) as never);
fakeServices('vfsList', new VfsListManager());
fakeServices('vfsRepository', new VfsRepository());
fakeServices('userVfsTurnRepository', new UserVfsTurnRepository());
fakeServices('projectComposerStatusManager', {forSession: async () => []} as never);
fakeServices('userVfsTurnManager', new UserVfsTurnManager());
fakeServices('vfsEntries', new VfsEntryManager());
import {VfsFileManager} from '../src/components/vfs/VfsFileManager';
import {useVfsFileManager} from '@/lib/hooks/vfs/useVfsFileManager';
import {coreT} from '@/lib/utils/i18n/core';
import {AppError} from '@novel-master/core/common';
import {Path} from '@novel-master/core/common';
import {openPopoverMenu, popoverCard, popoverItemLabels} from './helpers/ui-test-utils';

/**
 * 行菜单是锚定在行尾 ⋯ 上的浮窗菜单（VfsRow 渲染 PopoverMenu）：点 ⋯ 打开，菜单项
 * 是卡片里带 onPress 的 Pressable，文案在 accessibilityLabel 上（= coreT 文案）。
 */
async function openRowMenu(root: TestRenderer.ReactTestInstance, name: string): Promise<void> {
    await openPopoverMenu(root, `vfs-row-menu-${name}`, `vfs-row-menu-content-${name}`);
}

/** 本行浮窗菜单卡片（菜单项全在这棵子树里；findByProps 浅命中会撞上同 testID 的 PopoverMenu 复合节点，按 onLayout 取真卡片）。 */
function rowMenuHost(root: TestRenderer.ReactTestInstance, name: string): TestRenderer.ReactTestInstance {
    return popoverCard(root, `vfs-row-menu-content-${name}`);
}

/** 本行浮窗菜单里 accessibilityLabel（= 文案）为 label 的菜单项。 */
function rowMenuItem(root: TestRenderer.ReactTestInstance, name: string, label: string): TestRenderer.ReactTestInstance {
    const item = rowMenuHost(root, name).findAll(node => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function').at(-1);
    expect(item).toBeDefined();
    return item!;
}

/** 本行浮窗菜单的菜单项文案列表（保持装配顺序）。 */
function rowMenuTitles(root: TestRenderer.ReactTestInstance, name: string): string[] {
    return popoverItemLabels(rowMenuHost(root, name));
}

// listDir 的默认返回：/note.md 文件行（含纳入元数据，toggle-include 用例依赖）。
// 显式标注返回类型：菜单收敛用例需要 mock 出目录行。
type DirEntry = {
    kind: 'file';
    path: string;
    mtimeMs: number;
    inclusionMode: 'auto' | 'show' | 'hide';
    displayState: string;
} | {
    kind: 'dir';
    path: string;
    mtimeMs: number;
    rule: undefined;
    fileCount: number;
};
const fixedDirEntries: DirEntry[] = [
    {
        kind: 'file',
        path: '/note.md',
        mtimeMs: 0,
        inclusionMode: 'auto',
        displayState: 'full',
    },
];

const listDir = jest.fn(async (): Promise<{ok: true; value: DirEntry[]}> => ({
    ok: true,
    value: fixedDirEntries,
}));
// 无 workplace 宿主（技能详情页 / 全库模板页）reload 走 vfs.list（T-M3）。
type ListEntry = {path: string; kind: 'file' | 'directory'};
const list = jest.fn(async (): Promise<{ok: true; value: ListEntry[]}> => ({
    ok: true,
    value: [{path: '/note.md', kind: 'file'} as ListEntry],
}));
const getDirRule = jest.fn(async () => ({ok: true as const, value: null}));
const setDirRule = jest.fn(async () => ({ok: true as const, value: undefined}));
// 纳入状态切换走 workplace.setFileRule（Step 13 起 manager 直调规则仓储口）。
const setFileRule = jest.fn(async () => ({ok: true as const, value: undefined}));

function flushPromises(): Promise<void> {
    return new Promise(resolve => setImmediate(resolve));
}

async function waitFor(
    predicate: () => boolean,
    options?: {maxAttempts?: number},
): Promise<void> {
    const maxAttempts = options?.maxAttempts ?? 50;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        if (predicate()) {
            return;
        }
        await act(async () => {
            await flushPromises();
        });
    }
    throw new Error('waitFor: condition not met');
}

const OPEN_FILE = jest.fn();
// fake workplace / vfs 必须是模块级稳定引用：reload 的依赖数组含 workplace，
// 渲染期新建对象会让 reload effect 每轮重跑成死循环。
// relativePath 是核心层 WorkplacePort/VfsPort 的同步换算方法（面包屑用），
// 参照点 = 服务 rootPath / 入参 base；fake 的 workplace 参照点取 '/'（与 Host
// 默认 rootPath 一致；rootPath=/subdir 的用例不锁面包屑文案）。
const FAKE_WORKPLACE = {rootPath: '/', listDir, getDirRule, setDirRule, setFileRule, relativePath: (path: string) => Path.relative('/', path)};
const FAKE_VFS = {list, relativePath: (path: string, base: string) => Path.relative(base, path)};
// workplace 行随构造参数整改改实例行（原 workplaceAt 造实例行退役，rootPath 逐方法
// 上传，listDir(rootPath, path)）：mobile 行（VfsListManager / VfsEntryManager 经
// Container.get('workplace') 直调方法）与核心行（VfsRepository 经 CoreServices.get
// ('workplace') 现取）都盖 FAKE_WORKPLACE 本体。登记必须在 FAKE_WORKPLACE 初始化
// 之后（fakeGet 直存直取，不再走造实例闭包）。
fakeServices('workplace', FAKE_WORKPLACE as never);
CoreServices.register('workplaceService', FAKE_WORKPLACE as never);
// 会话工作区根（统一路径模型）；sessionId 与 pull/push 判定用它。
const SESSION_ROOT = '/projects/p1/sessions/s1/workplace';

function Host({rootPath = '/', withWorkplace = true}: {rootPath?: string; withWorkplace?: boolean}) {
    const fm = useVfsFileManager({
        vfs: FAKE_VFS as any,
        workplace: withWorkplace ? FAKE_WORKPLACE as any : undefined,
        sessionId: 's1',
        onOpenFile: OPEN_FILE,
        rootPath,
    });
    return <VfsFileManager fm={fm} />;
}

/** 复位被 mock 的服务：每次用例自己决定返回值。 */
function resetMenuServiceMocks() {
    mockFn(mockPickImportBytes).mockReset();
    mockFn(mockImportBytes).mockReset();
    mockFn(mockExportBytes).mockReset();
    mockFn(mockExportBytes).mockResolvedValue({ok: true, value: 'saved'});
}

describe('VfsFileManager session list (no BlockStore capture)', () => {
    let tree: TestRenderer.ReactTestRenderer | undefined;

    beforeEach(() => {
        listDir.mockClear();
        list.mockClear();
        getDirRule.mockClear();
        setDirRule.mockClear();
        setFileRule.mockClear();
        mockShowToast.mockClear();
        capturedMoreMenuOnSelect = undefined;
        capturedDirRuleOnSave = undefined;
        capturedMoreMenu = undefined;
        capturedImportSheet = undefined;
        capturedDismissOverlays = undefined;
        // 复位各用例可能改过的 listDir / list 返回值（默认只有 /note.md 文件行）。
        listDir.mockResolvedValue({ok: true, value: fixedDirEntries});
        list.mockResolvedValue({
            ok: true,
            value: [{path: '/note.md', kind: 'file'} as ListEntry],
        });
        resetMenuServiceMocks();
    });

    afterEach(() => {
        if (tree != null) {
            act(() => {
                tree!.unmount();
            });
        }
        tree = undefined;
    });

    it('T-M2：单次 reload 只调一次 listDir，不调 vfs.list / buildListRows / getDirRule', async () => {
        await act(async () => {
            tree = TestRenderer.create(<Host />);
            await flushPromises();
        });

        expect(listDir).toHaveBeenCalledTimes(1);
        // 实例行 rootPath 逐方法上传：listDir(工作区根, 目标目录)。
        expect(listDir).toHaveBeenCalledWith('/', '/');
        expect(list).not.toHaveBeenCalled();
    });

    it('T-M2：纳入切换后同样只重调一次 listDir（不再局部重映射）', async () => {
        await act(async () => {
            tree = TestRenderer.create(<Host />);
            await flushPromises();
        });
        expect(listDir).toHaveBeenCalledTimes(1);

        await openRowMenu(tree!.root, 'note.md');

        await act(async () => {
            rowMenuItem(tree!.root, 'note.md', coreT({key: 'label.workplace.inclusion.show'})).props.onPress();
            await flushPromises();
        });

        expect(setFileRule).toHaveBeenCalledWith({path: '/note.md', inclusionMode: 'show'});
        // 规则写成功后直接重调 listDir 刷新，仍不触碰 vfs.list。
        expect(listDir).toHaveBeenCalledTimes(2);
        expect(listDir).toHaveBeenLastCalledWith('/', '/');
        expect(list).not.toHaveBeenCalled();
    });

    it('path change triggers listDir reload for the new directory', async () => {
        await act(async () => {
            tree = TestRenderer.create(<Host />);
            await flushPromises();
        });
        listDir.mockClear();

        await act(async () => {
            tree!.update(<Host rootPath="/subdir" />);
            await flushPromises();
        });
        // 工作区根不变（FAKE_WORKPLACE.rootPath = '/'），换的是目标目录。
        expect(listDir).toHaveBeenCalledWith('/', '/subdir');
    });

    it('T-WEC6: setDirRule 经文件浏览器成功且不依赖 capture', async () => {
        await act(async () => {
            tree = TestRenderer.create(<Host />);
            await flushPromises();
        });
        listDir.mockClear();

        const moreBtn = tree!.root.findByProps({testID: 'vfs-more-action'});
        await act(async () => {
            moreBtn.props.onPress();
            await flushPromises();
        });
        expect(capturedMoreMenuOnSelect).toBeDefined();

        await act(async () => {
            capturedMoreMenuOnSelect!('directory-rule');
            await flushPromises();
        });

        await waitFor(() => capturedDirRuleOnSave != null);
        expect(getDirRule).toHaveBeenCalled();

        await act(async () => {
            await capturedDirRuleOnSave!({
                dirPath: '/',
                ruleEnabled: true,
                sortField: 'name',
                sortOrder: 'asc',
                fillPolicy: 'filename',
            });
            await flushPromises();
        });

        expect(setDirRule).toHaveBeenCalled();
        // 规则保存后直接重调 listDir（rootPath 逐方法上传）。
        expect(listDir).toHaveBeenCalledWith('/', '/');
    });

    it('file toggle-include 仅 cycle 规则（setFileRule auto→show），无 BlockStore', async () => {
        await act(async () => {
            tree = TestRenderer.create(<Host />);
            await flushPromises();
        });

        await openRowMenu(tree!.root, 'note.md');

        await act(async () => {
            rowMenuItem(tree!.root, 'note.md', coreT({key: 'label.workplace.inclusion.show'})).props.onPress();
            await flushPromises();
        });

        expect(setFileRule).toHaveBeenCalledWith({path: '/note.md', inclusionMode: 'show'});
    });
});

/**
 * vfs-import-export-menu Step 5（T-MM1 / T-MM2 / T-MM4 / T-MM5）：菜单收敛为
 * 「导入」「导出」+ 第三张导入形式 sheet + 导出按行类型分流。
 */
describe('VfsFileManager 导入导出菜单（Step 5）', () => {
    let tree: TestRenderer.ReactTestRenderer | undefined;

    beforeEach(() => {
        listDir.mockClear();
        list.mockClear();
        mockShowToast.mockClear();
        capturedMoreMenu = undefined;
        capturedImportSheet = undefined;
        capturedConfirm = undefined;
        capturedImportChoice = undefined;
        capturedDismissOverlays = undefined;
        list.mockResolvedValue({
            ok: true,
            value: [{path: '/note.md', kind: 'file'} as ListEntry],
        });
        listDir.mockResolvedValue({ok: true, value: fixedDirEntries});
        resetMenuServiceMocks();
    });

    afterEach(() => {
        if (tree != null) {
            act(() => {
                tree!.unmount();
            });
        }
        tree = undefined;
        jest.restoreAllMocks();
    });

    async function renderAndSettle(element: React.ReactElement) {
        await act(async () => {
            tree = TestRenderer.create(element);
            await flushPromises();
        });
    }

    async function openMoreMenu() {
        const btn = tree!.root.findByProps({testID: 'vfs-more-action'});
        await act(async () => {
            btn.props.onPress();
            await flushPromises();
        });
    }

    /** 按下最近一次确认弹窗的「确认」（捕获自 ConfirmDialog 替身）。 */
    async function pressConfirm(): Promise<void> {
        expect(capturedConfirm).toBeDefined();
        await act(async () => {
            capturedConfirm!.onConfirm();
            await flushPromises();
        });
    }

    it('T-MM1：dir 行菜单与 more 菜单都是「导入」「导出」，旧三项已退役', async () => {
        // 有 workplace 的宿主行来自 listDir（排序即返回序），目录行在此 mock。
        listDir.mockResolvedValue({
            ok: true,
            value: [
                {kind: 'dir', path: '/sub', mtimeMs: 0, rule: undefined, fileCount: 0},
                fixedDirEntries[0]!,
            ],
        });
        await renderAndSettle(<Host />);

        await openRowMenu(tree!.root, 'sub');
        // 行菜单是锚定浮窗菜单：菜单项以 accessibilityLabel（= 文案）断言，顺序 = 装配顺序。
        const dirTitles = rowMenuTitles(tree!.root, 'sub');
        expect(dirTitles).toEqual([
            coreT({key: 'ui.common.export'}),
            coreT({key: 'ui.common.import'}),
            coreT({key: 'ui.common.on'}),
            coreT({key: 'ui.common.rename'}),
            coreT({key: 'ui.common.delete'}),
        ]);
        expect(dirTitles).not.toContain('导出 ZIP');
        expect(dirTitles).not.toContain('导入 ZIP');
        expect(dirTitles).not.toContain('导入角色卡');

        await openMoreMenu();
        expect(capturedMoreMenu!.items.map(i => i.action)).toEqual([
            'create-directory',
            'create-file',
            'import',
            'export',
            'directory-rule',
        ]);
        const moreLabels = capturedMoreMenu!.items.map(i => i.label);
        expect(moreLabels).toContain('导入');
        expect(moreLabels).toContain('导出');
    });

    it('T-MM2：file 行菜单含「导出」', async () => {
        await renderAndSettle(<Host />);
        await openRowMenu(tree!.root, 'note.md');
        expect(rowMenuTitles(tree!.root, 'note.md')).toEqual([
            coreT({key: 'ui.common.export'}),
            coreT({key: 'label.workplace.inclusion.show'}),
            coreT({key: 'ui.common.rename'}),
            coreT({key: 'ui.common.delete'}),
        ]);
    });

    it('T-MM2：无 workplace（技能详情页）时 file 行菜单不含「导出」', async () => {
        await renderAndSettle(<Host withWorkplace={false} />);
        await openRowMenu(tree!.root, 'note.md');
        expect(rowMenuTitles(tree!.root, 'note.md')).toEqual([
            coreT({key: 'ui.common.rename'}),
            coreT({key: 'ui.common.delete'}),
        ]);
    });

    it('T-MM5：file 行「导出」走 exportBytes（format: file，path=行路径）', async () => {
        await renderAndSettle(<Host />);
        await openRowMenu(tree!.root, 'note.md');

        await act(async () => {
            rowMenuItem(tree!.root, 'note.md', coreT({key: 'ui.common.export'})).props.onPress();
            await flushPromises();
        });

        expect(mockFn(mockExportBytes)).toHaveBeenCalledWith(expect.objectContaining({
            format: 'file',
            path: '/note.md',
        }));
        expect(mockShowToast).toHaveBeenCalledWith('文件已保存到所选位置', {kind: 'success'});
    });

    it('T-MM2：dir 行「导出」走 exportBytes（format: zip，path=目录路径）', async () => {
        // 目录行才有 /sub 可导出：有 workplace 时行来自 listDir，须先 mock 出该目录行（同 T-MM1）。
        listDir.mockResolvedValue({
            ok: true,
            value: [
                {kind: 'dir', path: '/sub', mtimeMs: 0, rule: undefined, fileCount: 0},
                fixedDirEntries[0]!,
            ],
        });
        await renderAndSettle(<Host />);
        await openRowMenu(tree!.root, 'sub');

        await act(async () => {
            rowMenuItem(tree!.root, 'sub', coreT({key: 'ui.common.export'})).props.onPress();
            await flushPromises();
        });

        expect(mockFn(mockExportBytes)).toHaveBeenCalledWith(expect.objectContaining({
            format: 'zip',
            path: '/sub',
        }));
        expect(mockShowToast).toHaveBeenCalledWith('ZIP 已保存到所选位置', {kind: 'success'});
    });

    it('T-MM4：「导入」开第三张 sheet（单文件 / ZIP 包 / 角色卡）', async () => {
        await renderAndSettle(<Host />);
        await openMoreMenu();
        expect(capturedImportSheet).toBeUndefined();

        await act(async () => {
            capturedMoreMenu!.onSelect('import');
            await flushPromises();
        });

        expect(capturedImportSheet).toBeDefined();
        expect(capturedImportSheet!.items).toEqual([
            {label: '单文件', action: 'file'},
            {label: 'ZIP 包', action: 'zip'},
            {label: '角色卡', action: 'character-card'},
        ]);
    });

    it('T-MM4：sheet 选 zip / character-card 各走两段式导入与独立文案（先选文件后确认）', async () => {
        await renderAndSettle(<Host />);
        await openMoreMenu();
        await act(async () => {
            capturedMoreMenu!.onSelect('import');
            await flushPromises();
        });

        const zipBytes = new Uint8Array([1, 2, 3]);
        mockFn(mockPickImportBytes).mockResolvedValue({ok: true as const, value: {bytes: zipBytes, fileName: 'x.zip'}});
        // 首调（未确认）恒 needs-confirm；确认后的二次调用 default 转 done。
        mockFn(mockImportBytes).mockResolvedValue({ok: true as const, value: {kind: 'done' as const, written: 3, skipped: 0}});
        mockFn(mockImportBytes).mockResolvedValueOnce({ok: true as const, value: {kind: 'needs-confirm' as const, conflicts: [] as string[], unit: 'subtree' as const}});

        // ZIP：确认正文是「覆盖全部文件」语义；首调（未确认）后才弹框。
        await act(async () => {
            capturedImportSheet!.onSelect('zip');
            await flushPromises();
        });
        expect(mockFn(mockPickImportBytes)).toHaveBeenCalledWith('zip');
        expect(mockFn(mockImportBytes)).toHaveBeenCalledTimes(1);
        expect(mockFn(mockImportBytes)).toHaveBeenLastCalledWith(expect.objectContaining({format: 'zip', targetDir: '/', bytes: zipBytes, confirmed: false}));
        expect(capturedConfirm).toBeDefined();
        expect(capturedConfirm!.title).toBe('导入 ZIP');
        expect(capturedConfirm!.message).toContain('全部文件');
        expect(capturedConfirm!.danger).toBe(true);
        const zipMessage = capturedConfirm!.message;
        await pressConfirm();
        await act(async () => {
            await flushPromises();
        });
        // 确认后用同一份字节二次调用（overwriteConfirmed: true）。
        expect(mockFn(mockImportBytes)).toHaveBeenCalledTimes(2);
        expect(mockFn(mockImportBytes)).toHaveBeenLastCalledWith(expect.objectContaining({format: 'zip', targetDir: '/', bytes: zipBytes, confirmed: true}));
        expect(mockShowToast).toHaveBeenCalledWith('ZIP 导入完成', {kind: 'success'});

        // 角色卡：标题与正文都与 ZIP 不同（独立文案）。
        mockFn(mockPickImportBytes).mockReset().mockResolvedValue({ok: true as const, value: {bytes: zipBytes, fileName: 'card.json'}});
        mockFn(mockImportBytes).mockReset().mockResolvedValue({ok: true as const, value: {kind: 'done' as const, written: 1, skipped: 0}});
        mockFn(mockImportBytes).mockResolvedValueOnce({ok: true as const, value: {kind: 'needs-confirm' as const, conflicts: [] as string[], unit: 'subtree' as const}});
        await act(async () => {
            capturedImportSheet!.onSelect('character-card');
            await flushPromises();
        });
        expect(capturedConfirm!.title).toBe('导入角色卡');
        expect(capturedConfirm!.message).toContain('同名角色卡文件');
        expect(capturedConfirm!.message).not.toBe(zipMessage);
        await pressConfirm();
        await act(async () => {
            await flushPromises();
        });
        expect(mockFn(mockImportBytes)).toHaveBeenLastCalledWith(expect.objectContaining({format: 'character-card', confirmed: true}));
        expect(mockShowToast).toHaveBeenCalledWith('已导入角色卡', {kind: 'success'});
    });

    it('T-MM4：dir 行「导入」→ ChoiceDialog 选 file 走两段式；同名冲突先确认再落库', async () => {
        const fileBytes = new Uint8Array([9]);
        mockFn(mockPickImportBytes).mockResolvedValue({ok: true as const, value: {bytes: fileBytes, fileName: 'note.md'}});
        mockFn(mockImportBytes).mockResolvedValue({ok: true as const, value: {kind: 'needs-confirm' as const, conflicts: ['/sub/a.md', '/sub/b.md'], unit: 'file' as const}});
        // 目录行才有「导入」入口（file 行菜单不含 import），有 workplace 时行来自 listDir，
        // 须先 mock 出 /sub 目录行。
        listDir.mockResolvedValue({
            ok: true,
            value: [
                {kind: 'dir', path: '/sub', mtimeMs: 0, rule: undefined, fileCount: 0},
                fixedDirEntries[0]!,
            ],
        });

        await renderAndSettle(<Host />);
        await openRowMenu(tree!.root, 'sub');
        // 点行菜单「导入」：带 subMenu 的项不关父菜单，subMenu.open() 打开「导入形式」ChoiceDialog。
        await act(async () => {
            rowMenuItem(tree!.root, 'sub', coreT({key: 'ui.common.import'})).props.onPress();
            await flushPromises();
        });
        expect(capturedImportChoice).toBeDefined();

        await act(async () => {
            // 与真组件同构的点按序列：先 onDismiss（收起弹窗与行菜单）再分派导入形式。
            capturedImportChoice!.onDismiss();
            capturedImportChoice!.items.find(item => item.testID === 'vfs-import-form-file')!.onPress();
            await flushPromises();
        });

        // targetDir 是目录路径（行菜单来源 = menuPath），不是文件路径；首调未确认。
        expect(mockFn(mockImportBytes)).toHaveBeenLastCalledWith(expect.objectContaining({format: 'file', targetDir: '/sub', bytes: fileBytes, fileName: 'note.md', confirmed: false}));
        // 冲突确认弹窗：文案带同名文件数，且确认前不落库。
        expect(capturedConfirm).toBeDefined();
        expect(capturedConfirm!.title).toBe('导入单文件');
        expect(capturedConfirm!.message).toBe(
            '目标处已有 2 个同名文件，覆盖后不可撤销，是否继续？',
        );
        expect(mockFn(mockImportBytes)).toHaveBeenCalledTimes(1);

        mockFn(mockImportBytes).mockResolvedValue({ok: true as const, value: {kind: 'done' as const, written: 1, skipped: 1}});
        await pressConfirm();
        await act(async () => {
            await flushPromises();
        });
        // 确认后同一份字节二次调用；跳过计数进 toast（非 UTF-8 明示）。
        expect(mockFn(mockImportBytes)).toHaveBeenCalledTimes(2);
        expect(mockFn(mockImportBytes)).toHaveBeenLastCalledWith(expect.objectContaining({format: 'file', targetDir: '/sub', bytes: fileBytes, confirmed: true}));
        expect(mockShowToast).toHaveBeenCalledWith(
            '已导入单文件，跳过 1 个非 UTF-8 文件',
            {kind: 'success'},
        );
    });

    it('T-MM4：单文件导入 picker 取消静默（无确认弹窗无 toast 无 core 调用）', async () => {
        mockFn(mockPickImportBytes).mockResolvedValue({ok: true as const, value: null});

        await renderAndSettle(<Host />);
        await openMoreMenu();
        await act(async () => {
            capturedMoreMenu!.onSelect('import');
            await flushPromises();
        });
        await act(async () => {
            capturedImportSheet!.onSelect('file');
            await flushPromises();
        });

        expect(capturedConfirm).toBeUndefined();
        expect(mockShowToast).not.toHaveBeenCalled();
        expect(mockFn(mockImportBytes)).not.toHaveBeenCalled();
    });

    it('T-MM4：单文件导入超限被拒（pick 预检 Result.err）→ toast 含「导入失败」与超限详情', async () => {
        mockFn(mockPickImportBytes).mockResolvedValue({
            ok: false as const,
            error: new AppError('VFS_SINGLE_FILE_TOO_LARGE', {
                sizeBytes: 34000000,
                maxBytes: 33554432,
            }),
        });

        await renderAndSettle(<Host />);
        await openMoreMenu();
        await act(async () => {
            capturedMoreMenu!.onSelect('import');
            await flushPromises();
        });
        await act(async () => {
            capturedImportSheet!.onSelect('file');
            await flushPromises();
        });

        // 失败不弹确认弹窗（超限发生在 picker 读字节阶段，走不到 needs-confirm）。
        expect(capturedConfirm).toBeUndefined();
        const toast = mockFn(mockShowToast).mock.calls.at(-1)?.[0] as string;
        expect(toast).toContain('导入失败');
        expect(toast).toContain('超过导入上限');
    });

    it('T-MM4：切走浮层（dismissAllOverlays）后导入 sheet 一并关闭', async () => {
        await renderAndSettle(<Host />);
        await openMoreMenu();
        await act(async () => {
            capturedMoreMenu!.onSelect('import');
            await flushPromises();
        });
        expect(capturedImportSheet).toBeDefined();

        capturedImportSheet = undefined;
        await act(async () => {
            capturedDismissOverlays!();
            await flushPromises();
        });
        expect(capturedImportSheet).toBeUndefined();
    });
});
