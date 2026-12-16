/**
 * T-U3：useVfsFileManager 控制器 hook 的行为测试（Step 13）。
 * 覆盖 reload、批量删除、批量移动、改名、导入冲突 confirm 五条路径，外加
 * 「key 变化后 currentPath 回到根」回归锁（v1.5.30~33 的跨会话串目录教训：
 * hook 挂在带 key 的内层组件里，key 重挂即状态重置）。
 *
 * 渲染形态 = 宿主形态：测试宿主调 useVfsFileManager 再渲染 ui 纯组件，
 * 断言落在 fake vfs 的调用与渲染树（确认/命名/选项三类弹窗捕获）上。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach, afterEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {fakeServices} from '../test-utils/fake-services';

const mockShowToast = jest.fn();
const mockTokens = {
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
};

jest.mock('@react-navigation/native', () => ({
    useFocusEffect: () => undefined,
    useIsFocused: () => true,
    // navigation-container-ref（「移动」入口的编程式导航）经本模块取工厂，给个空 ref。
    createNavigationContainerRef: () => ({current: null}),
}));

jest.mock('../src/ui/theme/ThemeContext', () => ({
    useTheme: () => ({tokens: mockTokens}),
}));

// ui/batch、ui/badge 走 ui/theme/ThemeContext 取色（不经 ThemeProvider 壳），单独 mock。
jest.mock('../src/ui/theme/ThemeContext', () => ({
    useTheme: () => ({tokens: mockTokens}),
}))

jest.mock('../src/ui/theme/ThemeContext', () => ({
    useTheme: () => ({tokens: mockTokens}),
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

jest.mock('@/lib/hooks/common/useDismissOverlaysOnBlur', () => ({
    useDismissOverlaysOnBlur: () => undefined,
}));

jest.mock('@/ui/toast/toast-context', () => ({
    useToast: () => ({showToast: mockShowToast}),
}));

// 行菜单项的断言落在真实渲染结果上（锚定浮窗菜单），不需要 paper 的 Menu 替身。
jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
    SafeAreaProvider: ({children}: {children: React.ReactNode}) => children,
}));

type CapturedSheet = {
    onSelect: (action: string) => void;
    items: {action: string; label?: string}[];
};

let capturedImportSheet: CapturedSheet | undefined;
/** T-M7：全部 sheet 的 props 按渲染顺序捕获（visible / items / onSelect）。 */
let mockCapturedSheets: CapturedSheet[] = [];

jest.mock('../src/ui/sheet/BottomSheetMenu', () => ({
    // 与真组件同构：某项 subMenu.visible 为 true 时整张切到子列表（观察面 = 真实渲染结果）。
    // 行菜单本身已是锚定 Menu（VfsRow 渲染），这里只剩 more 菜单与「导入形式」两张 sheet：
    // more 菜单的断言走 toolbar.moreMenu 模型，sheet 侧只捕获「导入形式」（含 file/zip）。
    BottomSheetMenu: ({
        visible,
        onSelect,
        items,
    }: {
        visible: boolean;
        onSelect: (action: string) => void;
        onClose: () => void;
        items: {action: string; label?: string; subMenu?: {visible: boolean; items: {action: string}[]; onSelect: (action: string) => void; onClose: () => void}}[];
    }) => {
        const opened = (items ?? []).find(item => item.subMenu?.visible)?.subMenu;
        const activeItems = opened != null ? opened.items : items ?? [];
        const activeOnSelect = opened != null ? opened.onSelect : onSelect;
        if (visible && activeItems.some(item => item.action === 'file' || item.action === 'zip')) {
            capturedImportSheet = {onSelect: activeOnSelect, items: activeItems};
        }
        if (visible) {
            mockCapturedSheets = [...mockCapturedSheets, {onSelect: activeOnSelect, items: activeItems}];
        }
        return null;
    },
}));

jest.mock('../src/components/vfs/DirectoryRuleSheet', () => ({
    DirectoryRuleSheet: () => null,
}));

/** 命名弹窗（TextInputDialog）：visible 期间捕获接线（title / 初始值 / validate / 回调）。 */
type CapturedPrompt = {
    title: string;
    placeholder?: string;
    initialValue?: string;
    autoFocus?: boolean;
    validate?: (value: string) => string | undefined;
    onSubmit: (value: string) => void;
    onCancel: () => void;
};
let capturedPrompt: CapturedPrompt | undefined;

jest.mock('../src/ui/dialog/TextInputDialog', () => ({
    TextInputDialog: (props: {visible: boolean} & Record<string, unknown>) => {
        capturedPrompt = props.visible ? (props as unknown as CapturedPrompt) : undefined;
        return null;
    },
}));

/** 确认弹窗（ConfirmDialog）：visible 期间捕获最近一次请求（title / message / danger / 回调）。 */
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

/** 导入形式选项弹窗（ChoiceDialog）：visible 期间捕获标题与三项（label / line / onPress）。 */
type CapturedChoice = {title: string; onDismiss: () => void; items: {label: string; line: string; testID?: string; onPress: () => void}[]};
let capturedImportChoice: CapturedChoice | undefined;

jest.mock('../src/ui/dialog/ChoiceDialog', () => ({
    ChoiceDialog: (props: {visible: boolean} & Record<string, unknown>) => {
        capturedImportChoice = props.visible ? (props as unknown as CapturedChoice) : undefined;
        return null;
    },
}));

// 「移动」入口走独立选择页（VfsMoveTarget）：hook 经 container ref 编程式导航（React 树外
// 同一条路），测试里把 ref 换成替身，断言 navigate 载荷。
const mockNavigate = jest.fn();

// 模板同步两口已收进 files 服务（编排骨架经登记表现取，fake-services 槽）：
// 拉取/推送断言落在这两个替身上（断言意图与原 sessions.pull/pushSessionTemplate 一致）。
// 旧 runtime-holder 与 vfs-io 仓储 mock 已随 C4 删除：vfs 三个子 hook（目录导航/条目
// 动作/传输）同批切登记行，槽填充见下方 vfsApi / vfsList / vfsEntries。
const mockPullTemplate = jest.fn(async () => ({ok: true as const, value: undefined}));
const mockPushTemplate = jest.fn(async () => ({ok: true as const, value: undefined}));
const mockUnifiedToolTurn = jest.fn((): boolean => false);
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));
fakeServices('files', {
    sessionTemplatePull: (...args: unknown[]) => mockPullTemplate(...args),
    sessionTemplatePush: (...args: unknown[]) => mockPushTemplate(...args),
    unifiedToolTurnEnabled: mockUnifiedToolTurn,
});

// vfs 三个子 hook（目录导航/条目动作/传输）同批切登记行：vfsApi 槽用 jest.fn 三件套
// （导入导出断言落它）；vfsList / vfsEntries 槽用真工厂 + 字面量假 deps（reload /
// 删除断言仍落 fakeVfs 与 fakeProjectWorkplace 的调用记录上）。workplace 条目假件
// 镜像 runtime.workplace 形态（构造参数整改后核心行 workplace 缓存的就是实例，
// rootPath 逐方法上传）：listDir / relativePath 引用同一批 jest.fn，再补 deleteRules
// 清理口（userVfsTurn 通道的规则清理走它）——假件本体在 fakeProjectWorkplace 定义处组装。
const mockPickImportBytes = jest.fn();
const mockImportBytes = jest.fn();
const mockExportBytes = jest.fn();
// 标签/校验三口随零件单例退役改经核心行现取（workplaceOps / vfsParts 常驻行，构造零条目依赖）。
fakeServices('vfsApi', {pickImportBytes: mockPickImportBytes, importBytes: mockImportBytes, exportBytes: mockExportBytes, inclusionModeLabel: mode => CoreServices.get('workplaceOpsService').inclusionModeLabel(mode), nextInclusionMode: mode => CoreServices.get('workplaceOpsService').nextInclusionMode(mode), validateEntryName: name => CoreServices.get('vfsService').validateEntryName(name)});
// 对象装配改道（原工厂直构）：假件登记后取真行——核心行 vfs / userVfsTurn
// 登进 CoreServices，手机端条目（vfs；workplace 假件见 fakeProjectWorkplace 处）与
// 假件行（projectComposerStatusManager / annotateDraftRepository）填进 fake-services 槽；
// vfsList / vfsEntries / vfsRepository / userVfsTurnRepository / userVfsTurnManager 五个真类实例
// 的类内取值属性调用时现取（reload / 删除断言仍落 fakeVfs 与 fakeProjectWorkplace
// 的调用记录上）。
CoreServices.register('vfs', (() => fakeVfs) as never);
CoreServices.register('userVfsTurnService', {} as never);
fakeServices('vfs', (() => fakeVfs) as never);
fakeServices('vfsRepository', new VfsRepository());
fakeServices('userVfsTurnRepository', new UserVfsTurnRepository());
fakeServices('userVfsTurnManager', new UserVfsTurnManager());
fakeServices('projectComposerStatusManager', {forSession: async () => []} as never);
fakeServices('annotateDraftRepository', {union: (attachments: readonly unknown[]) => attachments} as never);
fakeServices('vfsList', new VfsListManager());
fakeServices('vfsEntries', new VfsEntryManager());

import {VfsRepositoryApi} from '@/lib/service/vfs/impl/vfs-repository.service';
import {VfsFileManager} from '../src/components/vfs/VfsFileManager';
import {useVfsFileManager, type VfsFileManagerController, type VfsFileManagerHandle} from '@/lib/hooks/vfs/useVfsFileManager';
import {type VfsBatchState} from '@/lib/model/vfs/vfs-batch';
import {type VfsToolbarModel} from '@/lib/model/vfs/vfs-file-manager';
import {vfsMoveTargetSlot} from '@/lib/hooks/vfs/vfs-move-target-callback';
import {navigationContainerRef} from '@/lib/utils/navigation-container-ref';
import {coreT} from '@/lib/utils/i18n/core';
import {AppError, Result} from '@novel-master/core/common';
import {Path} from '@novel-master/core/common';
import {type WorkplacePort} from '@novel-master/core/service/workplace';
import {CoreServices} from '@novel-master/core/registry';
import {VfsRepository} from '@/lib/repository/vfs/impl/vfs.repository';
import {UserVfsTurnRepository} from '@/lib/repository/vfs/impl/user-vfs-turn.repository';
import {VfsListManager} from '@/lib/service/vfs/impl/vfs-list.service';
import {VfsEntryManager} from '@/lib/service/vfs/impl/vfs-entry.service';
import {UserVfsTurnManager} from '@/lib/service/vfs/impl/user-vfs-turn.service';
import {openPopoverMenu, popoverCard} from './helpers/ui-test-utils';

/**
 * fake Vfs：list 按目录返回固定行；delete / renamePath 记录调用（global 域写路径
 * 直达 repository，断言最贴近真实 IO 形状）。
 */
const listByPath: Record<string, {path: string; kind: 'file' | 'directory'; relativePath?: string}[]> = {
    '/': [
        {path: '/sub', kind: 'directory', relativePath: 'sub'},
        {path: '/note.md', kind: 'file', relativePath: 'note.md'},
    ],
    '/sub': [{path: '/sub/inner.md', kind: 'file', relativePath: 'inner.md'}],
};

const fakeVfs = {
    list: jest.fn(async (path: string) => ({ok: true as const, value: listByPath[path] ?? []})),
    // 面包屑同步换算（spec vfs-path-interface §5.3）：相对入参 base，走核心层 Path.relative。
    relativePath: (path: string, base: string) => Path.relative(base, path),
    // VfsMove.move 改名前会 read 源与目标判冲突：read 必须按「真实存在性」返回，
    // 否则目标恒 ok 会被当成 VFS_ALREADY_EXISTS 拦下；目录以 VFS_IS_DIRECTORY 表达。
    read: jest.fn(async (path: string) => {
        if (path === '/note.md' || path === '/sub/inner.md') {
            return {ok: true as const, value: {path, content: 'x', version: 1, mtimeMs: 0}};
        }
        if (path === '/sub') {
            return {ok: false as const, error: new AppError('VFS_IS_DIRECTORY', {path})};
        }
        return {ok: false as const, error: new AppError('VFS_NOT_FOUND', {path})};
    }),
    delete: jest.fn(async (_path: string, _options?: {recursive?: boolean; cleanupRules?: unknown}): Promise<Result<void, AppError>> => Result.ok(undefined)),
    renamePath: jest.fn(async (_from: string, _to: string) => ({ok: true as const, value: undefined})),
    renamePrefix: jest.fn(async (_from: string, _to: string) => ({ok: true as const, value: undefined})),
};

function flushPromises(): Promise<void> {
    return new Promise(resolve => setImmediate(resolve));
}

async function settle(tree: TestRenderer.ReactTestRenderer): Promise<void> {
    await act(async () => {
        await flushPromises();
    });
    void tree;
}

/** project 宿主的 fake workplace：引用必须稳定（reload 依赖它，换引用会无限重刷）。 */
const fakeProjectWorkplace = {
    rootPath: '/',
    listDir: jest.fn(async () => ({ok: true as const, value: []})),
    // 面包屑同步换算：参照点固定 rootPath（spec vfs-path-interface §5.3）。
    relativePath: (path: string) => Path.relative('/', path),
};
// 手机端 workplace 条目假件（核心行实例形态，rootPath 逐方法上传）：reload / 删除
// 编排经 Container.get('workplace') 直调本假件，listDir 与上方 prop 同一批 jest.fn
// （断言落同一处）；deleteRules 清理口与原工厂返回体一致。
fakeServices('workplace', {...fakeProjectWorkplace, deleteRules: async () => ({ok: true as const, value: undefined})} as never);

function Host({project}: {project?: boolean} = {}) {
    const fm = useVfsFileManager({
        vfs: fakeVfs as never,
        workplace: project ? (fakeProjectWorkplace as never) : undefined,
        rootPath: '/',
        // 接通「移动」入口（独立选择页）：面包屑根一级任意定名。
        moveTargetLabel: '根',
        onOpenFile: jest.fn(),
    });
    return <VfsFileManager fm={fm} />;
}

function mockFn(fn: unknown) {
    return fn as jest.Mock<(...args: any[]) => any>;
}

describe('useVfsFileManager（T-U3 五条路径 + key 重挂回根）', () => {
    let tree: TestRenderer.ReactTestRenderer | undefined;

    beforeEach(() => {
        mockShowToast.mockClear();
        fakeVfs.list.mockClear();
        fakeVfs.delete.mockClear();
        fakeVfs.renamePath.mockClear();
        fakeVfs.renamePrefix.mockClear();
        capturedImportSheet = undefined;
        mockCapturedSheets = [];
        capturedPrompt = undefined;
        capturedConfirm = undefined;
        capturedImportChoice = undefined;
        mockNavigate.mockReset();
        // container ref 替身（编程式导航）：isReady 为真、navigate 收载荷。
        (navigationContainerRef as {current: unknown}).current = {navigate: mockNavigate, isReady: () => true};
        mockFn(mockPickImportBytes).mockReset();
        mockFn(mockImportBytes).mockReset();
        mockFn(mockExportBytes).mockReset();
        mockFn(mockPullTemplate).mockReset().mockResolvedValue({ok: true as const, value: undefined});
        mockFn(mockPushTemplate).mockReset().mockResolvedValue({ok: true as const, value: undefined});
    });

    afterEach(() => {
        if (tree != null) {
            act(() => {
                tree!.unmount();
            });
        }
        tree = undefined;
        (navigationContainerRef as {current: unknown}).current = null;
        jest.restoreAllMocks();
    });

    async function renderHost(props?: {project?: boolean}): Promise<void> {
        await act(async () => {
            tree = TestRenderer.create(<Host {...props} />);
            await flushPromises();
        });
    }

    /** 点行尾 ⋯ 打开本行的浮窗菜单（PopoverMenu：点锚点 → 量测替身 → 手动回填卡片高度）。 */
    async function openRowMenu(name: string): Promise<void> {
        await openPopoverMenu(tree!.root, `vfs-row-menu-${name}`, `vfs-row-menu-content-${name}`);
    }

    /** 本行浮窗菜单里 accessibilityLabel（= 项文案）为 label 的项（项是带 onPress 的 Pressable）。 */
    function rowMenuItem(name: string, label: string): TestRenderer.ReactTestInstance {
        const card = popoverCard(tree!.root, `vfs-row-menu-content-${name}`);
        const item = card.findAll(node => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function').at(-1);
        expect(item).toBeDefined();
        return item!;
    }

    /** 长按进入批量并勾选该行。 */
    async function longPressRow(name: string): Promise<void> {
        const item = tree!.root.findByProps({testID: `vfs-row-item-${name}`});
        await act(async () => {
            item.props.onLongPress();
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

    it('reload：挂载即 list 当前目录并渲染行', async () => {
        await renderHost();
        expect(fakeVfs.list).toHaveBeenCalledWith('/');
        // 目录行 + 文件行都在列表里。
        expect(tree!.root.findByProps({testID: 'vfs-row-item-sub'})).toBeDefined();
        expect(tree!.root.findByProps({testID: 'vfs-row-item-note.md'})).toBeDefined();
    });

    it('切目录时旧目录的在途 reload 回来后不覆盖新目录的行（cr-fix-spec M8）', async () => {
        const listImpl = fakeVfs.list.getMockImplementation()!;
        let releaseSub: (value: {ok: true; value: typeof listByPath[string]}) => void = () => undefined;
        function HandleHost() {
            const fm = useVfsFileManager({vfs: fakeVfs as never, rootPath: '/', onOpenFile: jest.fn()});
            capturedHandle = fm.handle;
            return <VfsFileManager fm={fm} />;
        }
        fakeVfs.list.mockImplementation(async (path: string) => (path === '/sub' ? new Promise(resolve => {
            releaseSub = resolve;
        }) : listImpl(path)));
        try {
            await act(async () => {
                tree = TestRenderer.create(<HandleHost />);
                await flushPromises();
            });
            // 进 sub（请求挂起）→ 回上级（根目录正常返回）→ sub 的旧请求才回来。
            await act(async () => {
                tree!.root.findByProps({testID: 'vfs-row-item-sub'}).props.onPress();
                await flushPromises();
            });
            expect(capturedHandle!.canGoUp()).toBe(true);
            await act(async () => {
                capturedHandle!.goUp();
                await flushPromises();
            });
            await act(async () => {
                releaseSub({ok: true, value: listByPath['/sub']!});
                await flushPromises();
            });
            expect(tree!.root.findByProps({testID: 'vfs-row-item-note.md'})).toBeDefined();
            expect(tree!.root.findAllByProps({testID: 'vfs-row-item-inner.md'})).toHaveLength(0);
        } finally {
            fakeVfs.list.mockImplementation(listImpl);
        }
    });

    it('路径展示只取根以下各级：根以上的 /projects/<项目>/workplace 不展示，goTo("/") 回到根', async () => {
        const listImpl = fakeVfs.list.getMockImplementation()!;
        const root = '/projects/p1/workplace';
        let fmSeen: ReturnType<typeof useVfsFileManager> | null = null;
        function HandleHost() {
            const fm = useVfsFileManager({vfs: fakeVfs as never, rootPath: root, onOpenFile: jest.fn()});
            fmSeen = fm;
            return <VfsFileManager fm={fm} />;
        }
        const underRoot = (path: string) => ({ok: true, value: (listByPath[path === root ? '/' : path.slice(root.length)] ?? []).map(entry => ({...entry, path: `${root}${entry.path}`}))});
        fakeVfs.list.mockImplementation(async (path: string) => (path.startsWith(root) ? underRoot(path) : listImpl(path)));
        try {
            await act(async () => {
                tree = TestRenderer.create(<HandleHost />);
                await flushPromises();
            });
            expect(fmSeen!.crumbs).toEqual([]);
            expect(tree!.root.findAllByProps({testID: 'vfs-current-path'})[0].props.children).toBe('/');
            await act(async () => {
                tree!.root.findByProps({testID: 'vfs-row-item-sub'}).props.onPress();
                await flushPromises();
            });
            expect(fmSeen!.crumbs).toEqual([{label: 'sub', path: `${root}/sub`}]);
            expect(tree!.root.findAllByProps({testID: 'vfs-current-path'})[0].props.children).toBe('/sub');
            await act(async () => {
                fmSeen!.goTo('/');
                await flushPromises();
            });
            expect(fmSeen!.currentPath).toBe(root);
        } finally {
            fakeVfs.list.mockImplementation(listImpl);
        }
    });

    it('批量删除遇受保护路径：提示显示归属根下的相对路径（不露内部段），不弹确认（vfs-path-interface §8.2）', async () => {
        const root = '/projects/p1/sessions/s9/workplace';
        listByPath[root] = [{path: `${root}/notes/a.md`, kind: 'file', relativePath: 'notes/a.md'}];
        function ProtectedHost() {
            const fm = useVfsFileManager({
                vfs: fakeVfs as never,
                rootPath: root,
                onOpenFile: jest.fn(),
                isProtectedPath: path => (path.endsWith('/a.md') ? '入口文件不可删除' : null),
            });
            return <VfsFileManager fm={fm} />;
        }
        try {
            await act(async () => {
                tree = TestRenderer.create(<ProtectedHost />);
                await flushPromises();
            });
            const item = tree!.root.findByProps({testID: 'vfs-row-item-a.md'});
            await act(async () => {
                item.props.onLongPress();
                await flushPromises();
            });
            const deleteBtn = tree!.root.findAllByProps({accessibilityLabel: '删除'})[0];
            expect(deleteBtn).toBeDefined();
            await act(async () => {
                deleteBtn.props.onPress();
                await flushPromises();
            });
            // 提示带被拦截路径的相对显示（核心层 relativeToOwningRoot），不再露内部段；
            // 拦截时不进确认弹窗。
            expect(mockShowToast).toHaveBeenCalledWith(coreT({key: "ui.vfs.protected_path_blocked", params: {path: 'notes/a.md'}}));
            expect(capturedConfirm).toBeUndefined();
        } finally {
            delete listByPath[root];
        }
    });

    it('批量删除：长按进批量 → 确认弹窗（danger）→ 逐项删除并刷新', async () => {
        await renderHost();
        await longPressRow('note.md');

        // BatchBar 出现：删除按钮（ui/batch BatchBar 的 delete 图标钮）带无障碍标签。
        const deleteBtn = tree!.root.findAllByProps({accessibilityLabel: '删除'})[0];
        expect(deleteBtn).toBeDefined();
        await act(async () => {
            deleteBtn.props.onPress();
            await flushPromises();
        });
        // ConfirmDialog（替身捕获）：标题/文案/确认钮与 danger 都是危险删除的确认语义。
        expect(capturedConfirm).toBeDefined();
        expect(capturedConfirm!.title).toBe('确认删除');
        expect(capturedConfirm!.message).toContain('1');
        expect(capturedConfirm!.confirmLabel).toBe('删除');
        expect(capturedConfirm!.danger).toBe(true);

        await pressConfirm();
        await settle(tree!);

        expect(fakeVfs.delete).toHaveBeenCalledWith('/note.md', {recursive: true, cleanupRules: true});
        // 删除后批量态退出、列表刷新（list 再次以根目录调用）。
        expect(tree!.root.findAllByProps({accessibilityLabel: '删除'}).length).toBe(0);
        expect(mockFn(fakeVfs.list).mock.calls.at(-1)?.[0]).toBe('/');
    });

    it('单个删除：行菜单 → 确认弹窗（文案带条目名，danger）→ 确认后删除并刷新', async () => {
        await renderHost();
        await openRowMenu('note.md');
        await act(async () => {
            rowMenuItem('note.md', coreT({key: 'ui.common.delete'})).props.onPress();
            await flushPromises();
        });
        expect(capturedConfirm).toBeDefined();
        expect(capturedConfirm!.title).toBe(coreT({key: 'ui.common.confirm_delete'}));
        expect(capturedConfirm!.message).toBe(coreT({key: 'ui.common.delete_named_confirm', params: {name: 'note.md'}}));
        expect(capturedConfirm!.confirmLabel).toBe(coreT({key: 'ui.common.delete'}));
        expect(capturedConfirm!.danger).toBe(true);

        await pressConfirm();
        await settle(tree!);
        expect(fakeVfs.delete).toHaveBeenCalledWith('/note.md', {recursive: true, cleanupRules: true});
        expect(mockFn(fakeVfs.list).mock.calls.at(-1)?.[0]).toBe('/');
    });

    it('T-M10：删除失败时提示且列表不变（不 reload）', async () => {
        const originalDelete = fakeVfs.delete.getMockImplementation();
        fakeVfs.delete.mockImplementation(async (path: string, _options?: {recursive?: boolean; cleanupRules?: unknown}) =>
            path === '/note.md' ? Result.err(new AppError('VFS_NOT_FOUND', {path})) : Result.ok(undefined));

        await renderHost();
        // 挂载 reload 之后记基准：失败路径不应再触发任何新的 list 调用。
        const listCallsAfterMount = mockFn(fakeVfs.list).mock.calls.length;
        await longPressRow('note.md');
        const deleteBtn = tree!.root.findAllByProps({accessibilityLabel: '删除'})[0];
        await act(async () => {
            deleteBtn.props.onPress();
            await flushPromises();
        });
        await pressConfirm();
        await settle(tree!);

        // 失败提示 + 不刷新（列表停在删除前的行）。
        expect(mockShowToast).toHaveBeenCalledWith(expect.stringContaining('删除失败'), {kind: 'error'});
        expect(mockFn(fakeVfs.list).mock.calls.length).toBe(listCallsAfterMount);
        expect(tree!.root.findByProps({testID: 'vfs-row-item-note.md'})).toBeDefined();
        fakeVfs.delete.mockImplementation(originalDelete!);
    });

    it('T-M12：批量移动：勾选混有目录与文件全部移入目标目录并刷新源目录', async () => {
        await renderHost();
        await longPressRow('note.md');
        // 已在批量态：长按第二行只切换勾选（目录 + 文件混合勾选）。
        await longPressRow('sub');

        // 批量条头部的「移动」进独立目标目录选择页（写确认回调槽后导航）。
        const moveBtn = tree!.root.findAllByProps({accessibilityLabel: '移动'})[0];
        expect(moveBtn).toBeDefined();
        await act(async () => {
            moveBtn.props.onPress();
            await flushPromises();
        });
        expect(mockNavigate).toHaveBeenCalledWith('VfsMoveTarget', {rootPath: '/', rootLabel: '根', originDir: '/', blockedPaths: ['/note.md', '/sub']});

        // 选择页确认（经回调槽回宿主执行移动）。
        const onConfirmDir = vfsMoveTargetSlot.take();
        expect(onConfirmDir).not.toBeNull();
        await act(async () => {
            onConfirmDir!('/archive');
            await flushPromises();
        });
        // 目录走 renamePrefix（整树前缀改名）、文件走 renamePath，两项全部移入目标目录。
        expect(fakeVfs.renamePrefix).toHaveBeenCalledWith('/sub', '/archive/sub');
        expect(fakeVfs.renamePath).toHaveBeenCalledWith('/note.md', '/archive/note.md');
        // 移动后批量态退出并刷新源目录（list 再以源目录调用）。
        expect(mockFn(fakeVfs.list).mock.calls.at(-1)?.[0]).toBe('/');
        expect(mockShowToast).toHaveBeenCalledWith('已移动 2 项', {kind: 'success'});
    });

    it('改名：行菜单 → 命名弹窗（TextInputDialog）→ rename 到同目录新名', async () => {
        await renderHost();
        await openRowMenu('note.md');

        await act(async () => {
            rowMenuItem('note.md', coreT({key: 'ui.common.rename'})).props.onPress();
            await flushPromises();
        });
        expect(capturedPrompt).toBeDefined();
        expect(capturedPrompt!.initialValue).toBe('note.md');
        expect(capturedPrompt!.autoFocus).toBe(true);

        await act(async () => {
            capturedPrompt!.onSubmit('renamed.md');
            await flushPromises();
        });
        expect(fakeVfs.renamePath).toHaveBeenCalledWith('/note.md', '/renamed.md');
        expect(mockFn(fakeVfs.list).mock.calls.at(-1)?.[0]).toBe('/');
    });

    it('命名弹窗校验内联：非法名字 validate 返回文案（不 toast），合法名字放行', async () => {
        await renderHost();
        await openRowMenu('note.md');
        await act(async () => {
            rowMenuItem('note.md', coreT({key: 'ui.common.rename'})).props.onPress();
            await flushPromises();
        });
        expect(capturedPrompt).toBeDefined();
        // EntryNameValidator 同规则：首尾空格 / 空名拒绝，合法名放行；错误走输入框下方红字（validate），不再 toast。
        expect(capturedPrompt!.validate?.(' x')).toBeDefined();
        expect(capturedPrompt!.validate?.('')).toBeDefined();
        expect(capturedPrompt!.validate?.('note.md')).toBeUndefined();
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('行菜单「导入」开 ChoiceDialog：单文件 / ZIP 包 / 角色卡 三项带图标，点击分派并收起', async () => {
        // project 宿主行来自 workplace.listDir：mock 出一个目录行（行菜单才有「导入」项）。
        mockFn(fakeProjectWorkplace.listDir).mockResolvedValue({ok: true as const, value: [{kind: 'dir' as const, path: '/sub', relativePath: 'sub', mtimeMs: 0, rule: undefined, fileCount: 0}]});
        mockFn(mockPickImportBytes).mockResolvedValue({ok: true as const, value: null});
        await renderHost({project: true});
        await openRowMenu('sub');
        await act(async () => {
            rowMenuItem('sub', coreT({key: 'ui.common.import'})).props.onPress();
            await flushPromises();
        });
        // 三项：文案沿用既有三键，图标是文件 / 压缩包 / 角色的单线图标。
        expect(capturedImportChoice).toBeDefined();
        expect(capturedImportChoice!.title).toBe(coreT({key: 'ui.common.import'}));
        expect(capturedImportChoice!.items.map(item => item.label)).toEqual([
            coreT({key: 'ui.vfs.import_kind_file'}),
            coreT({key: 'ui.vfs.import_kind_zip'}),
            coreT({key: 'ui.vfs.import_kind_card'}),
        ]);
        expect(capturedImportChoice!.items.map(item => item.line)).toEqual(['doc', 'package', 'user']);

        // 点「ZIP 包」（与真组件同构的点按序列：先 onDismiss 收起弹窗与行菜单，再分派导入形式）。
        await act(async () => {
            capturedImportChoice!.onDismiss();
            capturedImportChoice!.items[1]!.onPress();
            await flushPromises();
        });
        expect(capturedImportChoice).toBeUndefined();
        expect(mockFn(mockPickImportBytes)).toHaveBeenCalledWith('zip');
    });

    it('导入冲突 confirm：先选文件，首调未确认，needs-confirm 才弹确认框，确认后同一份字节落库', async () => {
        const pickedBytes = new Uint8Array([7]);
        mockFn(mockPickImportBytes).mockResolvedValue({ok: true as const, value: {bytes: pickedBytes, fileName: 'note.md'}});
        mockFn(mockImportBytes).mockResolvedValue({ok: true as const, value: {kind: 'done' as const, written: 1, skipped: 0}});
        mockFn(mockImportBytes).mockResolvedValueOnce({ok: true as const, value: {kind: 'needs-confirm' as const, conflicts: ['/note.md', '/note2.md'], unit: 'file' as const}});

        // 带 workplace 的宿主才有导入入口（more 菜单「导入」项 + 一层子菜单）。
        await renderHost({project: true});
        await act(async () => {
            tree!.root.findByProps({testID: 'vfs-more-action'}).props.onPress();
            await flushPromises();
        });
        // more sheet（五项，新建两项在前）选「导入」→ 子菜单展开 → 选单文件。
        const moreSheet = mockCapturedSheets.filter(s => s.items.length === 5).at(-1)!;
        await act(async () => {
            moreSheet.onSelect('import');
            await flushPromises();
        });
        expect(capturedImportSheet).toBeDefined();
        await act(async () => {
            capturedImportSheet!.onSelect('file');
            await flushPromises();
        });

        // 首调（confirmed:false）已发生；确认弹窗带同名文件数。
        expect(mockFn(mockImportBytes)).toHaveBeenLastCalledWith(expect.objectContaining({format: 'file', confirmed: false, bytes: pickedBytes}));
        expect(capturedConfirm).toBeDefined();
        expect(capturedConfirm!.message).toContain('2');
        expect(capturedConfirm!.confirmLabel).toBe('导入');
        expect(capturedConfirm!.danger).toBe(true);

        await pressConfirm();
        await settle(tree!);
        // 确认后同一份字节二次调用（confirmed:true）。
        expect(mockFn(mockImportBytes)).toHaveBeenCalledTimes(2);
        expect(mockFn(mockImportBytes)).toHaveBeenLastCalledWith(expect.objectContaining({format: 'file', confirmed: true, bytes: pickedBytes}));
        expect(mockShowToast).toHaveBeenCalledWith('已导入单文件', {kind: 'success'});
    });

    it('角色卡导入失败：二次调用返回 err 弹 import_failed，不 reload 不出成功 toast', async () => {
        mockFn(mockPickImportBytes).mockResolvedValue({ok: true as const, value: {bytes: new Uint8Array([1]), fileName: 'card.json'}});
        mockFn(mockImportBytes).mockResolvedValueOnce({ok: true as const, value: {kind: 'needs-confirm' as const, conflicts: [] as string[], unit: 'subtree' as const}});

        await renderHost({project: true});
        await act(async () => {
            tree!.root.findByProps({testID: 'vfs-more-action'}).props.onPress();
            await flushPromises();
        });
        const moreSheet = mockCapturedSheets.filter(s => s.items.length === 5).at(-1)!;
        await act(async () => {
            moreSheet.onSelect('import');
            await flushPromises();
        });
        expect(capturedImportSheet).toBeDefined();
        await act(async () => {
            capturedImportSheet!.onSelect('character-card');
            await flushPromises();
        });

        mockFn(mockImportBytes).mockResolvedValue({
            ok: false as const,
            error: new AppError('VFS_CHARACTER_CARD_UNRECOGNIZED', {detail: '坏卡片'}),
        });
        // 确认弹窗（角色卡导入确认文案）确认 → 二次调用 err → 弹「导入失败」并停在原状态。
        await pressConfirm();
        await settle(tree!);
        expect(mockFn(mockImportBytes)).toHaveBeenCalledTimes(2);
        expect(mockFn(mockImportBytes)).toHaveBeenLastCalledWith(expect.objectContaining({format: 'character-card', confirmed: true}));
        expect(mockShowToast).toHaveBeenCalledWith(expect.stringContaining('导入失败'), {kind: 'error'});
        expect(mockShowToast).not.toHaveBeenCalledWith(expect.stringContaining('已导入角色卡'));
    });

    it('key 变化后 currentPath 回到根：子目录里重挂，list 从 / 重新开始', async () => {
        await renderHost();
        // 进入 /sub：list 以 /sub 调用。
        await act(async () => {
            tree!.root.findByProps({testID: 'vfs-row-item-sub'}).props.onPress();
            await flushPromises();
        });
        expect(mockFn(fakeVfs.list).mock.calls.at(-1)?.[0]).toBe('/sub');

        // 换 key 重挂（宿主内层组件的 key 形态）：hook 状态整体重置，回到根目录。
        await act(async () => {
            tree!.update(<Host key="session-vfs-next" />);
            await flushPromises();
        });
        expect(mockFn(fakeVfs.list).mock.calls.at(-1)?.[0]).toBe('/');
        expect(tree!.root.findAllByProps({testID: 'vfs-current-path'})[0].props.children).toBe('/');
    });

    it('handle：canGoUp / goUp / reload 可供宿主 imperative 调用', async () => {
        let capturedHandle: VfsFileManagerHandle | undefined;
        function HandleHost() {
            const fm = useVfsFileManager({vfs: fakeVfs as never, rootPath: '/', onOpenFile: jest.fn()});
            capturedHandle = fm.handle;
            return <VfsFileManager fm={fm} />;
        }
        await act(async () => {
            tree = TestRenderer.create(<HandleHost />);
            await flushPromises();
        });
        expect(capturedHandle!.canGoUp()).toBe(false);
        capturedHandle!.reload();
        await flushPromises();
        // reload 触发新一轮 list。
        expect(mockFn(fakeVfs.list).mock.calls.length).toBeGreaterThanOrEqual(2);
    });
});

/**
 * T-M5（Step 10）：批量态与行内表现——长按进入后 batch.active 为 true、行尾槽从
 * ⋯ 菜单换成勾选框（40×40 等高槽，行高不跳）；全选开关在全部选中后变为取消
 * 全选；删除当前目录全部条目后自动退出；只读场景 canSelect 为 false、不进批量。
 */
describe('T-M5：批量状态机与行内表现', () => {
    let tree: TestRenderer.ReactTestRenderer | undefined;
    let fmCapture: VfsFileManagerController | undefined;

    function BatchHost({readOnly}: {readOnly?: boolean}) {
        fmCapture = useVfsFileManager({vfs: fakeVfs as never, rootPath: '/', readOnly, onOpenFile: jest.fn()});
        return <VfsFileManager fm={fmCapture} />;
    }

    beforeEach(() => {
        mockShowToast.mockClear();
        fakeVfs.list.mockClear();
        fakeVfs.delete.mockClear();
        capturedConfirm = undefined;
        fmCapture = undefined;
        listByPath['/'] = [
            {path: '/sub', kind: 'directory'},
            {path: '/note.md', kind: 'file'},
        ];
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

    async function renderHost(readOnly?: boolean): Promise<void> {
        await act(async () => {
            tree = TestRenderer.create(<BatchHost readOnly={readOnly} />);
            await flushPromises();
        });
    }

    async function longPressRow(name: string): Promise<void> {
        const item = tree!.root.findByProps({testID: `vfs-row-item-${name}`});
        await act(async () => {
            item.props.onLongPress();
            await flushPromises();
        });
    }

    /** 按批量条上指定无障碍标签的图标按钮（paper IconButton 首个匹配节点即带 onPress）。 */
    async function pressBatchButton(label: string): Promise<void> {
        const btn = tree!.root.findAllByProps({accessibilityLabel: label})[0];
        await act(async () => {
            btn.props.onPress();
            await flushPromises();
        });
    }

    /** 行内勾选框的选中态（行子树里第一个带 accessibilityState 的 checkbox 节点）。 */
    function rowChecked(name: string): boolean | undefined {
        const row = tree!.root.findByProps({testID: `vfs-row-item-${name}`});
        const box = row.findAll(node => node.props.accessibilityRole === 'checkbox' && node.props.accessibilityState != null)[0];
        return box?.props.accessibilityState.checked;
    }

    function checkboxCount(): number {
        return tree!.root.findAll(node => node.props.accessibilityRole === 'checkbox').length;
    }

    it('进入批量态：batch.active 为 true，行尾槽 ⋯ 换成勾选框', async () => {
        await renderHost();
        expect(fmCapture!.batch.canSelect).toBe(true);
        // 常态：行尾只有 ⋯ 菜单，没有勾选框。
        expect(checkboxCount()).toBe(0);

        await longPressRow('note.md');
        expect(fmCapture!.batch.active).toBe(true);
        expect(fmCapture!.batch.selectedCount).toBe(1);
        expect(rowChecked('note.md')).toBe(true);
        expect(rowChecked('sub')).toBe(false);
        // 每行行尾槽都是勾选框、⋯ 菜单消失，批量条（全选按钮）出现。
        expect(checkboxCount()).toBeGreaterThanOrEqual(2);
        expect(tree!.root.findAllByProps({testID: 'vfs-row-menu-note.md'})).toEqual([]);
        expect(tree!.root.findAllByProps({accessibilityLabel: '全选'}).length).toBeGreaterThan(0);
    });

    it('全选切换：全部选中后开关变为取消全选，再按全部取消', async () => {
        await renderHost();
        await longPressRow('note.md');

        await pressBatchButton('全选');
        expect(fmCapture!.batch.allSelected).toBe(true);
        expect(rowChecked('note.md')).toBe(true);
        expect(rowChecked('sub')).toBe(true);
        expect(tree!.root.findAllByProps({accessibilityLabel: '全不选'}).length).toBeGreaterThan(0);

        await pressBatchButton('全不选');
        expect(fmCapture!.batch.allSelected).toBe(false);
        expect(rowChecked('note.md')).toBe(false);
        expect(rowChecked('sub')).toBe(false);
        expect(tree!.root.findAllByProps({accessibilityLabel: '全选'}).length).toBeGreaterThan(0);
    });

    it('删除当前目录全部条目后自动退出批量态', async () => {
        await renderHost();
        await longPressRow('note.md');
        await pressBatchButton('全选');
        // 删除生效后目录清空：fake 与真实删除同形（reload 拿到空列表）。
        delete listByPath['/'];

        await pressBatchButton('删除');
        expect(capturedConfirm).toBeDefined();
        await act(async () => {
            capturedConfirm!.onConfirm();
            await flushPromises();
        });
        await settle(tree!);

        // 勾选的两项各删一次，批量条消失（自动退出），列表为空。
        expect(fakeVfs.delete).toHaveBeenCalledTimes(2);
        expect(fmCapture!.batch.active).toBe(false);
        expect(tree!.root.findAllByProps({accessibilityLabel: '全选'})).toEqual([]);
        expect(tree!.root.findAllByProps({testID: 'vfs-row-item-note.md'})).toEqual([]);
    });

    it('只读场景 canSelect 为 false：长按不进批量', async () => {
        await renderHost(true);
        expect(fmCapture!.batch.canSelect).toBe(false);

        // 状态机侧长按是 no-op；组件侧 readOnly 也不挂 onLongPress（readonly 用例已锁）。
        fmCapture!.actions.onRowLongPress('note.md');
        await act(async () => {
            await flushPromises();
        });
        expect(fmCapture!.batch.active).toBe(false);
        expect(tree!.root.findAllByProps({accessibilityLabel: '全选'})).toEqual([]);
    });
});

/**
 * T-M3：无 workplace 的两类宿主（全库模板页物理树、技能详情页 meta 域 VFS）。
 * reload 走 vfs.list（不调 workplace.listDir），排序保持目录在前文件在后，
 * 行无徽标与工作区副标题，面包屑 label 仍来自 list 的合成目录行。
 */
describe('T-M3：无 workplace 宿主（vfs.list + orphan 排序）', () => {
    let tree: TestRenderer.ReactTestRenderer | undefined;

    beforeEach(() => {
        mockShowToast.mockClear();
        fakeVfs.list.mockClear();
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

    it('reload 走 vfs.list：排序目录在前文件在后、行无徽标、面包屑 label 来自 list', async () => {
        const originalList = fakeVfs.list.getMockImplementation();
        // 物理树合成目录行带 label（项目名）；list 原序文件在前，orphan 排序把目录提前。
        fakeVfs.list.mockImplementation(async (path: string) =>
            path === '/'
                ? {ok: true as const, value: [
                    {path: '/z-file.md', kind: 'file' as const},
                    {path: '/proj', kind: 'directory' as const, label: '我的小说'},
                ]}
                : {ok: true as const, value: []});

        function TreeHost() {
            const fm = useVfsFileManager({vfs: fakeVfs as never, rootPath: '/', onOpenFile: jest.fn()});
            return <VfsFileManager fm={fm} />;
        }
        await act(async () => {
            tree = TestRenderer.create(<TreeHost />);
            await flushPromises();
        });

        // 数据源断言：reload 只发 vfs.list，无任何 workplace 调用（宿主未传 workplace）。
        expect(fakeVfs.list).toHaveBeenCalledWith('/');
        // 排序与改前一致：目录在前、文件在后（行 testID 用展示名，嵌套节点去重保序）。
        const rowIds = [...new Set(tree!.root.findAll(node => typeof node.props.testID === 'string' && node.props.testID.startsWith('vfs-row-item-')).map(node => node.props.testID))];
        expect(rowIds).toEqual(['vfs-row-item-我的小说', 'vfs-row-item-z-file.md']);
        // 行无徽标：file 行的「跟随」徽标被剥掉（非工作区域无纳入语义）。
        expect(tree!.root.findAll(node => node.props.children === '跟随')).toHaveLength(0);

        // 进入带 label 的合成目录行：面包屑 label 来自 list（项目名替换路径段）。
        await act(async () => {
            tree!.root.findByProps({testID: 'vfs-row-item-我的小说'}).props.onPress();
            await flushPromises();
        });
        // 单段路径的 label 替换保留根斜杠前缀（pathWithLabels 逐段替换语义）。
        expect(tree!.root.findAllByProps({testID: 'vfs-current-path'})[0].props.children).toBe('/我的小说');
        fakeVfs.list.mockImplementation(originalList!);
    });
});

/**
 * T-M7（Step 11）：标签行菜单模型（moreMenu，开关状态由 hook 持有；新建两项收在其中）与
 * actionsInHost 渲染门控——true 时不渲染新建 / 更多按钮与批量条（A1 导航条只剩
 * 返回与路径），false 时照旧渲染（A16）。
 */
describe('T-M7：标签行菜单模型与 actionsInHost 渲染', () => {
    function MenuHost({readOnly, project}: {readOnly?: boolean; project?: boolean}) {
        fmCapture = useVfsFileManager({
            vfs: fakeVfs as never,
            workplace: project ? (fakeProjectWorkplace as never) : undefined,
            rootPath: '/',
            readOnly,
            onOpenFile: jest.fn(),
        });
        return <VfsFileManager fm={fmCapture} actionsInHost={project} />;
    }

    beforeEach(() => {
        mockShowToast.mockClear();
        fakeVfs.list.mockClear();
        mockCapturedSheets = [];
        capturedPrompt = undefined;
        capturedConfirm = undefined;
        capturedImportChoice = undefined;
        fmCapture = undefined;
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

    async function renderMenuHost(props: {readOnly?: boolean; project?: boolean} = {}): Promise<void> {
        await act(async () => {
            tree = TestRenderer.create(<MenuHost {...props} />);
            await flushPromises();
        });
    }

    it('项目工作区「更多」五项（新建目录 / 新建文件在前），选择「新建目录」直接进命名弹窗', async () => {
        await renderMenuHost({project: true});
        const moreMenu = fmCapture!.toolbar.moreMenu!;
        expect(moreMenu.items.map(item => item.key)).toEqual(['create-directory', 'create-file', 'import', 'export', 'directory-rule']);
        expect(moreMenu.visible).toBe(false);
        act(() => moreMenu.open());
        await act(async () => {
            await flushPromises();
        });
        expect(fmCapture!.toolbar.moreMenu!.visible).toBe(true);
        await act(async () => {
            fmCapture!.toolbar.moreMenu!.onSelect('create-directory');
            await flushPromises();
        });
        expect(capturedPrompt).toBeDefined();
        expect(capturedPrompt!.initialValue).toBe('');
    });

    it('项目工作区「更多」的导入带一层 subMenu；子菜单选择 ZIP 走既有确认链', async () => {
        // 两段式（Step 12）：确认框在首调 needs-confirm 之后弹，先 mock pick + 首调。
        mockFn(mockPickImportBytes).mockResolvedValue({ok: true as const, value: {bytes: new Uint8Array([1]), fileName: 'x.zip'}});
        mockFn(mockImportBytes).mockResolvedValue({ok: true as const, value: {kind: 'needs-confirm' as const, conflicts: [] as string[], unit: 'subtree' as const}});
        await renderMenuHost({project: true});
        const moreMenu = fmCapture!.toolbar.moreMenu!;
        const importItem = moreMenu.items.find(item => item.key === 'import')!;
        expect(importItem.subMenu).toBeDefined();
        expect(importItem.subMenu!.items.map(item => item.key)).toEqual(['file', 'zip', 'character-card']);

        // 点「导入」→ 子菜单展开：同一张 sheet 渲染切到三格式子列表。
        expect(importItem.subMenu!.visible).toBe(false);
        act(() => moreMenu.open());
        await act(async () => {
            await flushPromises();
        });
        importItem.subMenu!.open();
        await act(async () => {
            await flushPromises();
        });
        expect(fmCapture!.toolbar.moreMenu!.items.find(item => item.key === 'import')!.subMenu!.visible).toBe(true);
        // 宿主形态下导入形式是居中的选项弹窗（接线见 chat-tab-screen 集成测试），不再有子列表 sheet。

        // 子菜单选 ZIP → runImportForm 分派 → 选文件 → 首调 needs-confirm → ZIP 导入确认弹窗。
        await act(async () => {
            fmCapture!.toolbar.moreMenu!.items.find(item => item.key === 'import')!.subMenu!.onSelect('zip');
            await flushPromises();
        });
        expect(capturedConfirm).toBeDefined();
        expect(capturedConfirm!.danger).toBe(true);
        expect(capturedConfirm!.confirmLabel).toBe('导入');
    });

    it('非项目宿主「更多」照旧含新建两项（无 workplace 无导入导出，保 A16）', async () => {
        await renderMenuHost();
        expect(fmCapture!.toolbar.moreMenu!.items.map(item => item.key)).toEqual(['create-directory', 'create-file']);
    });

    it('只读场景：两菜单为 null、批量态关闭（canSelect=false）、不渲染更多按钮', async () => {
        await renderMenuHost({readOnly: true});
        expect(fmCapture!.toolbar.moreMenu).toBeNull();
        expect(fmCapture!.batch.canSelect).toBe(false);
        expect(fmCapture!.batch.active).toBe(false);
        expect(tree!.root.findAllByProps({testID: 'vfs-more-action'})).toEqual([]);
    });

    it('actionsInHost=true 不渲染更多按钮与批量条（A1）；false 照旧渲染（A16）', async () => {
        // false（技能页 / 会话工作区形态）：更多按钮在，进批量后批量条（全选）在。
        await renderMenuHost();
        expect(tree!.root.findAllByProps({testID: 'vfs-more-action'}).length).toBeGreaterThan(0);
        await act(async () => {
            fmCapture!.actions.onRowLongPress('/note.md');
            await flushPromises();
        });
        expect(tree!.root.findAllByProps({accessibilityLabel: '全选'}).length).toBeGreaterThan(0);
        act(() => {
            tree!.unmount();
        });
        tree = undefined;

        // true（项目工作区标签）：更多按钮、批量条与自己的导航栏都不渲染，路径由宿主标题行的面包屑承载。
        await renderMenuHost({project: true});
        expect(tree!.root.findAllByProps({testID: 'vfs-more-action'})).toEqual([]);
        expect(tree!.root.findAllByProps({testID: 'vfs-current-path'})).toEqual([]);
        await act(async () => {
            fmCapture!.actions.onRowLongPress('/note.md');
            await flushPromises();
        });
        expect(tree!.root.findAllByProps({accessibilityLabel: '全选'})).toEqual([]);
    });
});

/**
 * T-M8 / T-M9 / T-M13（Step 12）：传输进行中状态与互斥。
 * T-M8 导入进行中 transfer 非空、toolbar.busy 为 true、再次触发被忽略（含模板
 * 拉取），结束后 transfer 归零并弹 toast；T-M9 导出进行中横幅出现、连点只触发
 * 一次、失败弹失败 toast；T-M13 zip 两段式（先选文件 → 首调未确认 → needs-confirm
 * 才弹框 → 同一份字节确认写入；取消不写入）。
 */
describe('T-M8/T-M9/T-M13：传输进行中状态与互斥', () => {
    let tree: TestRenderer.ReactTestRenderer | undefined;

    /** 会话工作区形态（模板拉取入口）；project 时带 workplace（导入导出菜单入口）。 */
    function TransferHost({project, pull, push}: {project?: boolean; pull?: boolean; push?: boolean} = {}) {
        fmCapture = useVfsFileManager({
            vfs: fakeVfs as never,
            workplace: project ? (fakeProjectWorkplace as never) : undefined,
            rootPath: '/',
            ...(pull ? {sessionId: 's1', pullFromParent: {sessionId: 's1'}} : {}),
            ...(push ? {sessionId: 's1', pushToParent: {sessionId: 's1'}} : {}),
            onOpenFile: jest.fn(),
        });
        return <VfsFileManager fm={fmCapture} />;
    }

    beforeEach(() => {
        mockShowToast.mockClear();
        fakeVfs.list.mockClear();
        mockCapturedSheets = [];
        capturedImportSheet = undefined;
        capturedConfirm = undefined;
        fmCapture = undefined;
        mockFn(mockPickImportBytes).mockReset();
        mockFn(mockImportBytes).mockReset();
        mockFn(mockExportBytes).mockReset();
        mockFn(mockPullTemplate).mockReset().mockResolvedValue({ok: true as const, value: undefined});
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

    async function renderTransferHost(props: {project?: boolean; pull?: boolean; push?: boolean} = {}): Promise<void> {
        await act(async () => {
            tree = TestRenderer.create(<TransferHost {...props} />);
            await flushPromises();
        });
    }

    /** 按下最近一次确认弹窗的「确认」（捕获自 ConfirmDialog 替身）。 */
    async function pressTransferConfirm(): Promise<void> {
        expect(capturedConfirm).toBeDefined();
        await act(async () => {
            capturedConfirm!.onConfirm();
            await flushPromises();
        });
    }

    /** more 菜单 → 导入子菜单 → 选 form。 */
    async function triggerImport(form: string): Promise<void> {
        await act(async () => {
            tree!.root.findByProps({testID: 'vfs-more-action'}).props.onPress();
            await flushPromises();
        });
        const moreSheet = mockCapturedSheets.filter(s => s.items.length === 5).at(-1)!;
        await act(async () => {
            moreSheet.onSelect('import');
            await flushPromises();
        });
        await act(async () => {
            capturedImportSheet!.onSelect(form);
            await flushPromises();
        });
    }

    it('T-M8：导入进行中 transfer 非空、toolbar.busy 为 true，再次触发被忽略；结束后归零并弹 toast', async () => {
        let release!: (v: {ok: true; value: {bytes: Uint8Array; fileName: string}}) => void;
        const gate = new Promise<{ok: true; value: {bytes: Uint8Array; fileName: string}}>(resolve => {
            release = resolve;
        });
        mockFn(mockPickImportBytes).mockReturnValue(gate as never);
        mockFn(mockImportBytes).mockResolvedValue({ok: true as const, value: {kind: 'done' as const, written: 1, skipped: 0}});
        await renderTransferHost({project: true});
        await triggerImport('zip');

        // 进行中：transfer 非空、busy 置位、横幅出现。
        expect(fmCapture!.transfer).toEqual({kind: 'import'});
        expect(fmCapture!.toolbar.busy).toBe(true);
        expect(tree!.root.findAllByProps({testID: 'vfs-transfer-banner'}).length).toBeGreaterThan(0);
        expect(mockFn(mockPickImportBytes)).toHaveBeenCalledTimes(1);

        // 再次触发被忽略：picker 不再被调（同一把 in-flight 守卫）。
        await triggerImport('zip');
        expect(mockFn(mockPickImportBytes)).toHaveBeenCalledTimes(1);

        // 放行 → done → 归零 + 成功 toast。
        release({ok: true, value: {bytes: new Uint8Array([1]), fileName: 'x.zip'}});
        await settle(tree!);
        expect(fmCapture!.transfer).toBeNull();
        expect(fmCapture!.toolbar.busy).toBe(false);
        expect(tree!.root.findAllByProps({testID: 'vfs-transfer-banner'})).toEqual([]);
        expect(mockFn(mockImportBytes)).toHaveBeenCalledTimes(1);
        expect(mockFn(mockImportBytes)).toHaveBeenLastCalledWith(expect.objectContaining({format: 'zip', targetDir: '/', confirmed: false}));
        expect(mockShowToast).toHaveBeenCalledWith('ZIP 导入完成', {kind: 'success'});
    });

    it('T-M8：模板拉取进行中被同一把守卫占用：拉取中再次触发忽略，结束后 toast', async () => {
        let release!: (v: {ok: true; value: undefined}) => void;
        const gate = new Promise<{ok: true; value: undefined}>(resolve => {
            release = resolve;
        });
        mockFn(mockPullTemplate).mockReturnValue(gate as never);
        await renderTransferHost({pull: true});

        // 确认弹窗 → 确认 → runPull 开始（进入 in-flight）。
        await act(async () => {
            fmCapture!.pull!.onPress();
            await flushPromises();
        });
        expect(capturedConfirm).toBeDefined();
        expect(capturedConfirm!.title).toBe(coreT({key: 'ui.vfs.sync_menu_title'}));
        expect(capturedConfirm!.message).toBe(coreT({key: 'ui.vfs.pull_confirm'}));
        expect(capturedConfirm!.confirmLabel).toBe(coreT({key: 'ui.vfs.sync_action'}));
        expect(capturedConfirm!.danger).toBe(true);
        await pressTransferConfirm();
        await act(async () => {
            await flushPromises();
        });
        expect(fmCapture!.transfer).toEqual({kind: 'import'});
        expect(fmCapture!.toolbar.busy).toBe(true);
        expect(mockFn(mockPullTemplate)).toHaveBeenCalledTimes(1);

        // 拉取中再次触发：确认后 begin 失败，runPull 不执行。
        await act(async () => {
            fmCapture!.pull!.onPress();
            await flushPromises();
        });
        await pressTransferConfirm();
        await act(async () => {
            await flushPromises();
        });
        expect(mockFn(mockPullTemplate)).toHaveBeenCalledTimes(1);

        // 放行 → 结束归零 + toast。
        release({ok: true, value: undefined});
        await settle(tree!);
        expect(fmCapture!.transfer).toBeNull();
        expect(fmCapture!.toolbar.busy).toBe(false);
        expect(mockShowToast).toHaveBeenCalledWith('同步完成', {kind: 'success'});
    });

    it('模板推送确认：ConfirmDialog（danger）确认后 runPush 完成 toast', async () => {
        await renderTransferHost({push: true});
        await act(async () => {
            fmCapture!.push!.onPress();
            await flushPromises();
        });
        expect(capturedConfirm).toBeDefined();
        expect(capturedConfirm!.title).toBe(coreT({key: 'ui.vfs.push_project_title'}));
        expect(capturedConfirm!.message).toBe(coreT({key: 'ui.vfs.push_confirm_mobile'}));
        expect(capturedConfirm!.confirmLabel).toBe(coreT({key: 'ui.cloud_sync.push_action'}));
        expect(capturedConfirm!.danger).toBe(true);

        await pressTransferConfirm();
        await settle(tree!);
        expect(mockFn(mockPushTemplate)).toHaveBeenCalledTimes(1);
        expect(mockShowToast).toHaveBeenCalledWith(coreT({key: 'ui.cloud_sync.push_done'}), {kind: 'success'});
        expect(fmCapture!.transfer).toBeNull();
    });

    it('T-SF4：pull/push 复制链在新键形下往返一致（sessionId 直传 + 会话服务按 sessionId 寻址）', async () => {
        const onPulled = jest.fn();
        const onPushed = jest.fn();
        function SyncHost(): React.ReactElement {
            fmCapture = useVfsFileManager({
                vfs: fakeVfs as never,
                workplace: fakeProjectWorkplace as never,
                rootPath: '/projects/p1/sessions/s1/workplace',
                sessionId: 's1',
                pullFromParent: {sessionId: 's1', onPulled},
                pushToParent: {sessionId: 's1', onPushed},
                onOpenFile: jest.fn(),
            });
            // 确认请求经 VfsFileManager 渲染的 ConfirmDialog 替身捕获（hook 只持状态，不直接弹）。
            return <VfsFileManager fm={fmCapture} />;
        }
        await act(async () => {
            tree = TestRenderer.create(<SyncHost />);
            await flushPromises();
        });
        expect(fmCapture!.pull).not.toBeNull();
        expect(fmCapture!.push).not.toBeNull();

        // pull：确认（ConfirmDialog，确认钮「同步」）→ sessions.pullSessionTemplate(sessionId) → onPulled 回调 + 成功 toast。
        await act(async () => {
            fmCapture!.pull!.onPress();
            await flushPromises();
        });
        expect(capturedConfirm!.confirmLabel).toBe(coreT({key: 'ui.vfs.sync_action'}));
        await pressTransferConfirm();
        await settle(tree!);
        expect(mockFn(mockPullTemplate)).toHaveBeenCalledWith('s1');
        expect(onPulled).toHaveBeenCalledTimes(1);
        expect(mockShowToast).toHaveBeenCalledWith(coreT({key: 'ui.vfs.sync_done'}), {kind: 'success'});

        // push：与 pull 对称（确认钮「推送」→ pushSessionTemplate(sessionId) → onPushed）。
        await act(async () => {
            fmCapture!.push!.onPress();
            await flushPromises();
        });
        expect(capturedConfirm!.confirmLabel).toBe(coreT({key: 'ui.cloud_sync.push_action'}));
        await pressTransferConfirm();
        await settle(tree!);
        expect(mockFn(mockPushTemplate)).toHaveBeenCalledWith('s1');
        expect(onPushed).toHaveBeenCalledTimes(1);
    });

    it('T-M9：导出进行中横幅出现、连点两次只触发一次；失败弹失败 toast', async () => {
        let release!: (v: {ok: false; error: AppError}) => void;
        const gate = new Promise<{ok: false; error: AppError}>(resolve => {
            release = resolve;
        });
        mockFn(mockExportBytes).mockReturnValue(gate as never);
        await renderTransferHost({project: true});

        // more 菜单「导出」→ ZIP 导出当前目录。
        await act(async () => {
            tree!.root.findByProps({testID: 'vfs-more-action'}).props.onPress();
            await flushPromises();
        });
        const moreSheet = mockCapturedSheets.filter(s => s.items.length === 5).at(-1)!;
        await act(async () => {
            moreSheet.onSelect('export');
            await flushPromises();
        });
        expect(fmCapture!.transfer).toEqual({kind: 'export'});
        expect(fmCapture!.toolbar.busy).toBe(true);
        expect(tree!.root.findAllByProps({testID: 'vfs-transfer-banner'}).length).toBeGreaterThan(0);
        expect(mockFn(mockExportBytes)).toHaveBeenCalledTimes(1);

        // 连点第二次：exportBytes 仍只调一次。
        await act(async () => {
            moreSheet.onSelect('export');
            await flushPromises();
        });
        expect(mockFn(mockExportBytes)).toHaveBeenCalledTimes(1);

        // 失败放行 → 失败 toast + 归零（横幅消失）。
        release({ok: false, error: new AppError('VFS_NOT_FOUND', {path: '/missing'})});
        await settle(tree!);
        expect(mockShowToast).toHaveBeenCalledWith(expect.stringContaining('导出失败'), {kind: 'error'});
        expect(fmCapture!.transfer).toBeNull();
        expect(tree!.root.findAllByProps({testID: 'vfs-transfer-banner'})).toEqual([]);
    });

    it('T-M13：zip 两段式：先选文件，首调未确认，needs-confirm 才弹框；取消不写入（end 收尾）；确认后同一份字节二次调用', async () => {
        const zipBytes = new Uint8Array([1, 2, 3]);
        mockFn(mockPickImportBytes).mockResolvedValue({ok: true as const, value: {bytes: zipBytes, fileName: 'x.zip'}});
        mockFn(mockImportBytes).mockResolvedValueOnce({ok: true as const, value: {kind: 'needs-confirm' as const, conflicts: [] as string[], unit: 'subtree' as const}});
        await renderTransferHost({project: true});

        // 先选文件 → 首调（confirmed:false）→ needs-confirm 弹确认弹窗（文案与改前一致）。
        await triggerImport('zip');
        expect(mockFn(mockPickImportBytes)).toHaveBeenCalledWith('zip');
        expect(mockFn(mockImportBytes)).toHaveBeenLastCalledWith(expect.objectContaining({format: 'zip', targetDir: '/', bytes: zipBytes, confirmed: false}));
        expect(capturedConfirm).toBeDefined();
        expect(capturedConfirm!.message).toContain('全部文件');

        // 用户取消：不写入、归零（取消路径 end() 收尾）、无 toast。
        await act(async () => {
            capturedConfirm!.onCancel();
            await flushPromises();
        });
        await settle(tree!);
        expect(mockFn(mockImportBytes)).toHaveBeenCalledTimes(1);
        expect(fmCapture!.transfer).toBeNull();
        expect(mockShowToast).not.toHaveBeenCalled();

        // 第二轮确认：同一份字节 confirmed:true 写入 → 成功 toast。
        mockFn(mockImportBytes).mockReset();
        mockFn(mockImportBytes).mockResolvedValue({ok: true as const, value: {kind: 'done' as const, written: 3, skipped: 0}});
        mockFn(mockImportBytes).mockResolvedValueOnce({ok: true as const, value: {kind: 'needs-confirm' as const, conflicts: [] as string[], unit: 'subtree' as const}});
        mockFn(mockPickImportBytes).mockResolvedValue({ok: true as const, value: {bytes: zipBytes, fileName: 'x.zip'}});
        await triggerImport('zip');
        await pressTransferConfirm();
        await settle(tree!);
        expect(mockFn(mockImportBytes)).toHaveBeenLastCalledWith(expect.objectContaining({format: 'zip', targetDir: '/', bytes: zipBytes, confirmed: true}));
        expect(mockShowToast).toHaveBeenCalledWith('ZIP 导入完成', {kind: 'success'});
    });
});

/**
 * 快照推送链的引用稳定回归锁（Step 11 功能小检）：壳 hook 的 rowPaths 必须用
 * useMemo 系在 nav.rows 上——渲染体内直接 map 每轮生成新数组，经 selectAll →
 * batch → batchModel → handle 一路失效到 WorkspaceVfsBrowser 的快照推送，宿主以
 * setState 反馈快照时就是挂载即死循环（React Maximum update depth exceeded）。
 * 本用例锁「rows 状态没变时重渲染，batch / toolbar 引用不变」。
 */
describe('toolbar / batch 引用稳定（快照推送链回归锁）', () => {
    let tree: TestRenderer.ReactTestRenderer | undefined;
    let batchRefs: VfsBatchState[];
    let toolbarRefs: VfsToolbarModel[];

    // 生产宿主（WorkspaceVfsBrowser）以 useMemo 系住 rootPath 等入参；transfer / entry 的
    // useCallback 依赖它们，内联字面量会让 toolbar 每渲染换引用。
    const probeOnOpenFile = jest.fn();

    function RefHost(): null {
        fmCapture = useVfsFileManager({vfs: fakeVfs as never, workplace: fakeProjectWorkplace as never, rootPath: '/', onOpenFile: probeOnOpenFile});
        batchRefs.push(fmCapture.batch);
        toolbarRefs.push(fmCapture.toolbar);
        return null;
    }

    beforeEach(() => {
        mockShowToast.mockClear();
        fakeVfs.list.mockClear();
        fmCapture = undefined;
        batchRefs = [];
        toolbarRefs = [];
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

    it('同 rows 状态重渲染：batch / toolbar 引用不变（rowPaths 系在 nav.rows 上）', async () => {
        await act(async () => {
            tree = TestRenderer.create(<RefHost />);
            await flushPromises();
        });
        const batchAfterReload = batchRefs.at(-1)!;
        const toolbarAfterReload = toolbarRefs.at(-1)!;

        // 相同 props/state 的强制重渲染：rowPaths 不得换引用（否则推送链逐级失效）。
        await act(async () => {
            tree!.update(<RefHost />);
        });
        expect(batchRefs.at(-1)).toBe(batchAfterReload);
        expect(toolbarRefs.at(-1)).toBe(toolbarAfterReload);
    });
});
