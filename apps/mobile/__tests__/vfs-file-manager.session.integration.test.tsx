/**
 * VfsFileManager 会话工作区集成测试：列表数据流、规则开关 / 目录规则保存、
 * 导入导出菜单与两段式确认（核心 VfsImportOutcome 的 needs-confirm 驱动）。
 *
 * 手机端单服务收口后：文件树经 `Container.get('vfsService')`（核心端口薄转发），
 * 列表装配经 `vfsList` 行（真实 VfsListManager：tree + 智能排序规则评估），
 * 导入导出经 `vfsIoService` / `vfsIoDocumentManager` 两个行，规则写入经
 * `vfsMetaService` 行。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach, afterEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {fakeServices} from '../test-utils/fake-services';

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

// Step 9 过渡：三个 VFS 图标正从 TabIcons 迁往 ui/vfs-file-manager/VfsIcons，
// VfsFileManager 未切完 import 前会拿到 undefined 组件；补齐导出让渲染不中断。
jest.mock('../src/ui/icons/TabIcons', () => ({
    ...jest.requireActual<Record<string, unknown>>('../src/ui/icons/TabIcons'),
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

let capturedMoreMenuOnSelect: ((action: string) => void) | undefined;
let capturedDirRuleOnSave: ((rule: unknown) => Promise<unknown>) | undefined;
/** more 菜单 / 其「导入形式」子列表的 items 与 onSelect（行菜单是浮窗卡片、导入形式走 ChoiceDialog，都不经 sheet 捕获）。 */
let capturedMoreMenu: CapturedSheet | undefined;
let capturedImportSheet: CapturedSheet | undefined;

jest.mock('../src/ui/sheet/BottomSheetMenu', () => ({
    // 与真组件同构：某项 subMenu.visible 为 true 时整张切到子列表（导入形式选择）。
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
        onSave: (rule: unknown) => Promise<unknown>;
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

// vfs 子 hook 已切登记行：导入导出经 vfsIoService / vfsIoDocumentManager，列表装配经
// vfsList 真类 + vfsService/coreSmartSortRule 两槽假件，规则写入经 vfsMetaService。
const mockPickImportBytes = jest.fn();
const mockImportZip = jest.fn();
const mockImportCharacterCard = jest.fn();
const mockImportFiles = jest.fn();
const mockExportZip = jest.fn();
const mockExportFiles = jest.fn();
const mockSaveExportBytes = jest.fn();
const mockVfsMetaUpdate = jest.fn();
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));
import {VfsFileManager} from '../src/components/vfs/VfsFileManager';
import {useVfsFileManager} from '@/lib/hooks/vfs/useVfsFileManager';
import {coreT} from '@/lib/utils/i18n/core';
import {AppError, Cancelled, Completed, Result} from '@novel-master/core/common';
import type {VfsEntryMeta, VfsEntryRule} from '@novel-master/core/model/vfs';
import {VfsListManager} from '@/lib/service/vfs/impl/vfs-list.service';
import {openPopoverMenu, popoverCard, popoverItemLabels} from './helpers/ui-test-utils';

type DirRule = Extract<VfsEntryRule, {kind: 'directory'}>;
const dirRule = (enabled: boolean): DirRule => ({kind: 'directory', enabled, sortField: 'name', sortOrder: 'asc', headCount: 0, tailCount: 1000, fillPolicy: 'header'});
const TREE_ENTRIES: VfsEntryMeta[] = [
    {path: '/sub', kind: 'directory', mtimeMs: 0, version: 0, rule: dirRule(false)},
    {path: '/subdir', kind: 'directory', mtimeMs: 0, version: 0, rule: dirRule(true)},
    {path: '/note.md', kind: 'file', mtimeMs: 0, version: 0, rule: {kind: 'file', inclusionMode: 'auto'}},
];

const tree = jest.fn(async (_rootPath: string) => Result.ok(TREE_ENTRIES));
const ls = jest.fn(async (_path: string) => Result.ok(TREE_ENTRIES));
const listRules = jest.fn(async () => Result.ok([]));
const FAKE_VFS = {
    tree,
    ls,
    rm: jest.fn(async () => Result.ok(undefined)),
    mv: jest.fn(async () => Result.ok(undefined)),
    write: jest.fn(async () => Result.ok(undefined)),
    mkdir: jest.fn(async () => Result.ok(undefined)),
    validateEntryName: (name: string) => {
        if (name.trim() === '' || name !== name.trim()) {
            return {ok: false as const, reason: {key: 'error.vfs.invalid_name.edge_spaces'}};
        }
        return {ok: true as const};
    },
};
fakeServices('files', {
    unifiedToolTurnEnabled: () => false,
    sessionTemplatePull: jest.fn(async () => Result.ok(undefined)),
    sessionTemplatePush: jest.fn(async () => Result.ok(undefined)),
});
fakeServices('vfsService', FAKE_VFS);
fakeServices('coreSmartSortRule', {listRules});
fakeServices('vfsList', new VfsListManager());
fakeServices('vfsMetaService', {update: (...args: unknown[]) => mockVfsMetaUpdate(...args)});
fakeServices('vfsIoService', {
    importZip: (...args: unknown[]) => mockImportZip(...args),
    importCharacterCard: (...args: unknown[]) => mockImportCharacterCard(...args),
    importFiles: (...args: unknown[]) => mockImportFiles(...args),
    exportZip: (...args: unknown[]) => mockExportZip(...args),
    exportFiles: (...args: unknown[]) => mockExportFiles(...args),
});
fakeServices('vfsIoDocumentManager', {
    pickImportBytes: (...args: unknown[]) => mockPickImportBytes(...args),
    saveExportBytes: (...args: unknown[]) => mockSaveExportBytes(...args),
});
fakeServices('userVfsTurnService', {
    clearPromptCaches: jest.fn(async () => Result.ok(undefined)),
    refreshComposerStatus: jest.fn(async () => undefined),
});
fakeServices('projectService', {getById: jest.fn(async () => Result.ok({id: 'p1', name: 'P1'}))});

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

function flushPromises(): Promise<void> {
    return new Promise(resolve => setImmediate(resolve));
}

const OPEN_FILE = jest.fn();

function Host({rootPath = '/', withWorkplace = true}: {rootPath?: string; withWorkplace?: boolean}) {
    const fm = useVfsFileManager({
        vfs: FAKE_VFS as never,
        workplaceRootPath: withWorkplace ? '/' : undefined,
        sessionId: 's1',
        onOpenFile: OPEN_FILE,
        rootPath,
    });
    return <VfsFileManager fm={fm} />;
}

type AsyncMockFn = jest.Mock<(...args: unknown[]) => Promise<unknown>>;
function mockFn(fn: unknown): AsyncMockFn {
    return fn as unknown as AsyncMockFn;
}

/** 复位被 mock 的服务：每次用例自己决定返回值。 */
function resetMenuServiceMocks() {
    mockFn(mockPickImportBytes).mockReset();
    mockFn(mockImportZip).mockReset();
    mockFn(mockImportCharacterCard).mockReset();
    mockFn(mockImportFiles).mockReset();
    mockFn(mockExportZip).mockReset();
    mockFn(mockExportFiles).mockReset();
    mockFn(mockSaveExportBytes).mockReset();
    mockFn(mockVfsMetaUpdate).mockReset();
    mockFn(mockVfsMetaUpdate).mockResolvedValue(Result.ok(undefined));
    mockFn(mockSaveExportBytes).mockResolvedValue(Result.ok(new Completed(undefined)));
    mockFn(mockExportZip).mockResolvedValue(Result.ok(new Uint8Array([1])));
    mockFn(mockExportFiles).mockResolvedValue(Result.ok({files: [{path: '/note.md', relativePath: 'note.md', content: 'hello'}], directoryPaths: []}));
}

describe('VfsFileManager session list (no BlockStore capture)', () => {
    let treeRenderer: TestRenderer.ReactTestRenderer | undefined;

    beforeEach(() => {
        tree.mockClear();
        ls.mockClear();
        listRules.mockClear();
        FAKE_VFS.rm.mockClear();
        FAKE_VFS.mv.mockClear();
        mockShowToast.mockClear();
        capturedMoreMenuOnSelect = undefined;
        capturedDirRuleOnSave = undefined;
        capturedMoreMenu = undefined;
        capturedImportSheet = undefined;
        capturedDismissOverlays = undefined;
        capturedConfirm = undefined;
        capturedImportChoice = undefined;
        resetMenuServiceMocks();
    });

    afterEach(() => {
        if (treeRenderer != null) {
            act(() => {
                treeRenderer!.unmount();
            });
        }
        treeRenderer = undefined;
    });

    it('T-M2：单次 reload 只调一次 tree 并走智能排序评估，不调 vfsService.ls', async () => {
        await act(async () => {
            treeRenderer = TestRenderer.create(<Host />);
            await flushPromises();
        });

        expect(tree).toHaveBeenCalledTimes(1);
        expect(tree).toHaveBeenCalledWith('/');
        expect(listRules).toHaveBeenCalledTimes(1);
        expect(ls).not.toHaveBeenCalled();
    });

    it('T-M2：纳入切换后同样只重调一次 tree（不调 vfsService.ls 之外的路径）', async () => {
        await act(async () => {
            treeRenderer = TestRenderer.create(<Host />);
            await flushPromises();
        });
        expect(tree).toHaveBeenCalledTimes(1);

        await openRowMenu(treeRenderer!.root, 'note.md');

        await act(async () => {
            rowMenuItem(treeRenderer!.root, 'note.md', coreT({key: 'label.workplace.inclusion.show'})).props.onPress();
            await flushPromises();
        });

        expect(mockVfsMetaUpdate).toHaveBeenCalledWith('/note.md', {kind: 'file', inclusionMode: 'show'});
        // 规则写成功后重取列表刷新：tree 再调一次（toggle 前读条目语义走一次 ls）。
        expect(ls).toHaveBeenCalledTimes(1);
        expect(tree).toHaveBeenCalledTimes(2);
    });

    it('path change triggers tree reload for the new directory', async () => {
        await act(async () => {
            treeRenderer = TestRenderer.create(<Host />);
            await flushPromises();
        });
        tree.mockClear();

        await act(async () => {
            treeRenderer!.update(<Host rootPath="/subdir" />);
            await flushPromises();
        });
        // 工作区根不变（workplaceRootPath = '/'），换的是浏览根目录；列表仍由 tree 驱动。
        expect(tree).toHaveBeenCalledWith('/');
        expect(ls).not.toHaveBeenCalled();
    });

    it('T-WEC6: 目录规则保存经 vfsMetaService.update 成功且触发重拉', async () => {
        await act(async () => {
            treeRenderer = TestRenderer.create(<Host rootPath="/sub" />);
            await flushPromises();
        });
        tree.mockClear();

        const moreBtn = treeRenderer!.root.findByProps({testID: 'vfs-more-action'});
        await act(async () => {
            moreBtn.props.onPress();
            await flushPromises();
        });
        expect(capturedMoreMenuOnSelect).toBeDefined();

        await act(async () => {
            capturedMoreMenuOnSelect!('directory-rule');
            await flushPromises();
        });

        expect(capturedDirRuleOnSave).toBeDefined();
        // 目录规则承载者已是条目上的整份 VfsEntryRule；打开前经 ls 查当前目录规则。
        expect(ls).toHaveBeenCalledWith('/');

        const nextRule: VfsEntryRule = {kind: 'directory', enabled: true, sortField: 'name', sortOrder: 'asc', headCount: 0, tailCount: 1000, fillPolicy: 'filename'};
        await act(async () => {
            await capturedDirRuleOnSave!(nextRule);
            await flushPromises();
        });

        expect(mockVfsMetaUpdate).toHaveBeenCalledWith('/sub', nextRule);
        // 规则保存后重拉列表（rootPath 逐方法上传的 workplace 根仍是 '/'）。
        expect(tree).toHaveBeenCalledWith('/');
    });

    it('file toggle-include 只 cycle 规则（vfsMetaService.update auto→show），无 BlockStore', async () => {
        await act(async () => {
            treeRenderer = TestRenderer.create(<Host />);
            await flushPromises();
        });

        await openRowMenu(treeRenderer!.root, 'note.md');

        await act(async () => {
            rowMenuItem(treeRenderer!.root, 'note.md', coreT({key: 'label.workplace.inclusion.show'})).props.onPress();
            await flushPromises();
        });

        expect(mockVfsMetaUpdate).toHaveBeenCalledWith('/note.md', {kind: 'file', inclusionMode: 'show'});
    });
});

/**
 * vfs-import-export-menu Step 5（T-MM1 / T-MM2 / T-MM4 / T-MM5）：菜单收敛为
 * 「导入」「导出」+ 导入形式三选 + 导出按行类型分流。
 */
describe('VfsFileManager 导入导出菜单（Step 5）', () => {
    let treeRenderer: TestRenderer.ReactTestRenderer | undefined;

    beforeEach(() => {
        tree.mockClear();
        ls.mockClear();
        listRules.mockClear();
        FAKE_VFS.rm.mockClear();
        FAKE_VFS.mv.mockClear();
        mockShowToast.mockClear();
        capturedMoreMenu = undefined;
        capturedMoreMenuOnSelect = undefined;
        capturedImportSheet = undefined;
        capturedConfirm = undefined;
        capturedImportChoice = undefined;
        capturedDismissOverlays = undefined;
        resetMenuServiceMocks();
    });

    afterEach(() => {
        if (treeRenderer != null) {
            act(() => {
                treeRenderer!.unmount();
            });
        }
        treeRenderer = undefined;
        jest.restoreAllMocks();
    });

    async function renderAndSettle(element: React.ReactElement) {
        await act(async () => {
            treeRenderer = TestRenderer.create(element);
            await flushPromises();
        });
    }

    async function openMoreMenu() {
        const btn = treeRenderer!.root.findByProps({testID: 'vfs-more-action'});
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
        await renderAndSettle(<Host />);

        await openRowMenu(treeRenderer!.root, 'sub');
        // 行菜单是锚定浮窗菜单：菜单项以 accessibilityLabel（= 文案）断言，顺序 = 装配顺序。
        const dirTitles = rowMenuTitles(treeRenderer!.root, 'sub');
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
        await openRowMenu(treeRenderer!.root, 'note.md');
        expect(rowMenuTitles(treeRenderer!.root, 'note.md')).toEqual([
            coreT({key: 'ui.common.export'}),
            coreT({key: 'label.workplace.inclusion.show'}),
            coreT({key: 'ui.common.rename'}),
            coreT({key: 'ui.common.delete'}),
        ]);
    });

    it('T-MM2：无 workplace（技能详情页）时 file 行菜单不含「导出」', async () => {
        await renderAndSettle(<Host withWorkplace={false} />);
        await openRowMenu(treeRenderer!.root, 'note.md');
        expect(rowMenuTitles(treeRenderer!.root, 'note.md')).toEqual([
            coreT({key: 'ui.common.rename'}),
            coreT({key: 'ui.common.delete'}),
        ]);
    });

    it('T-MM5：file 行「导出」走 exportFiles（paths=[行路径]）并按文件名另存', async () => {
        await renderAndSettle(<Host />);
        await openRowMenu(treeRenderer!.root, 'note.md');

        await act(async () => {
            rowMenuItem(treeRenderer!.root, 'note.md', coreT({key: 'ui.common.export'})).props.onPress();
            await flushPromises();
        });

        expect(mockFn(mockExportFiles)).toHaveBeenCalledWith({paths: ['/note.md']});
        expect(mockFn(mockSaveExportBytes)).toHaveBeenCalledWith(new TextEncoder().encode('hello'), 'note.md');
        expect(mockShowToast).toHaveBeenCalledWith(coreT({key: 'ui.vfs.file_saved_location'}), {kind: 'success'});
    });

    it('T-MM2：dir 行「导出」走 exportZip（baseDirectory/paths=目录路径）并另存', async () => {
        await renderAndSettle(<Host />);
        await openRowMenu(treeRenderer!.root, 'sub');

        await act(async () => {
            rowMenuItem(treeRenderer!.root, 'sub', coreT({key: 'ui.common.export'})).props.onPress();
            await flushPromises();
        });

        expect(mockFn(mockExportZip)).toHaveBeenCalledWith({baseDirectory: '/sub', paths: ['/sub']});
        expect(mockFn(mockSaveExportBytes)).toHaveBeenCalledWith(new Uint8Array([1]), 'sub.zip');
        expect(mockShowToast).toHaveBeenCalledWith(coreT({key: 'ui.common.zip_saved'}), {kind: 'success'});
    });

    it('T-MM4：「导入」开导入形式三选（单文件 / ZIP 包 / 角色卡）', async () => {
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

    it('T-MM4：sheet 选 zip / character-card 走核心 needs-confirm 两段式导入与确认文案', async () => {
        await renderAndSettle(<Host />);
        await openMoreMenu();
        await act(async () => {
            capturedMoreMenu!.onSelect('import');
            await flushPromises();
        });

        const zipBytes = new Uint8Array([1, 2, 3]);
        mockFn(mockPickImportBytes).mockReset().mockResolvedValue({ok: true as const, value: new Completed({bytes: zipBytes, fileName: 'x.zip'})});
        mockFn(mockImportZip).mockReset();
        mockFn(mockImportZip).mockResolvedValueOnce({ok: true as const, value: {status: 'needs-confirm' as const, conflicts: [] as string[]}});
        mockFn(mockImportZip).mockResolvedValueOnce({ok: true as const, value: {status: 'applied' as const, written: 3}});

        // ZIP：确认正文是「覆盖全部文件」语义；首调回 needs-confirm 后才弹框。
        await act(async () => {
            capturedImportSheet!.onSelect('zip');
            await flushPromises();
        });
        expect(mockFn(mockPickImportBytes)).toHaveBeenCalledWith('zip');
        expect(mockFn(mockImportZip)).toHaveBeenCalledTimes(1);
        expect(mockFn(mockImportZip)).toHaveBeenLastCalledWith({bytes: zipBytes, targetPath: '/', overwriteConfirmed: false});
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
        expect(mockFn(mockImportZip)).toHaveBeenCalledTimes(2);
        expect(mockFn(mockImportZip)).toHaveBeenLastCalledWith({bytes: zipBytes, targetPath: '/', overwriteConfirmed: true});
        expect(mockShowToast).toHaveBeenCalledWith(coreT({key: 'ui.vfs.zip_import_done'}), {kind: 'success'});

        // 角色卡：标题独立；正文与 ZIP 共用整棵替换确认文案（旧只覆盖同名卡的文案已不接线）。
        const cardBytes = new Uint8Array([4, 5]);
        mockFn(mockPickImportBytes).mockReset().mockResolvedValue({ok: true as const, value: new Completed({bytes: cardBytes, fileName: 'card.json'})});
        mockFn(mockImportCharacterCard).mockReset();
        mockFn(mockImportCharacterCard).mockResolvedValueOnce({ok: true as const, value: {status: 'needs-confirm' as const, conflicts: [] as string[]}});
        mockFn(mockImportCharacterCard).mockResolvedValueOnce({ok: true as const, value: {status: 'applied' as const, written: 1}});
        await act(async () => {
            capturedImportSheet!.onSelect('character-card');
            await flushPromises();
        });
        expect(mockFn(mockPickImportBytes)).toHaveBeenCalledWith('characterCard');
        expect(mockFn(mockImportCharacterCard)).toHaveBeenLastCalledWith({bytes: cardBytes, targetPath: '/', overwriteConfirmed: false});
        expect(capturedConfirm!.title).toBe('导入角色卡');
        expect(capturedConfirm!.message).toBe(zipMessage);
        await pressConfirm();
        await act(async () => {
            await flushPromises();
        });
        expect(mockFn(mockImportCharacterCard)).toHaveBeenLastCalledWith({bytes: cardBytes, targetPath: '/', overwriteConfirmed: true});
        expect(mockShowToast).toHaveBeenCalledWith(coreT({key: 'ui.vfs.card_import_done'}), {kind: 'success'});
    });

    it('T-MM4：dir 行「导入」→ ChoiceDialog 选 file 走两段式；同名冲突先确认再落库', async () => {
        const fileBytes = new Uint8Array([9]);
        mockFn(mockPickImportBytes).mockResolvedValue({ok: true as const, value: new Completed({bytes: fileBytes, fileName: 'note.md'})});
        mockFn(mockImportFiles).mockReset();
        mockFn(mockImportFiles).mockResolvedValueOnce({ok: true as const, value: {kind: 'needs-confirm' as const, conflicts: ['/sub/a.md', '/sub/b.md']}});
        mockFn(mockImportFiles).mockResolvedValueOnce({ok: true as const, value: {kind: 'done' as const, written: ['/sub/note.md'], skippedBinary: ['/sub/skip.bin']}});

        await renderAndSettle(<Host />);
        await openRowMenu(treeRenderer!.root, 'sub');
        // 点行菜单「导入」：带 subMenu 的项不关父菜单，subMenu.open() 打开「导入形式」ChoiceDialog。
        await act(async () => {
            rowMenuItem(treeRenderer!.root, 'sub', coreT({key: 'ui.common.import'})).props.onPress();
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
        expect(mockFn(mockImportFiles)).toHaveBeenLastCalledWith({
            targetDir: '/sub',
            entries: [{relativePath: 'note.md', kind: 'file', bytes: fileBytes}],
            overwriteConfirmed: false,
        });
        // 冲突确认弹窗：文案带同名文件数，且确认前不落库。
        expect(capturedConfirm).toBeDefined();
        expect(capturedConfirm!.title).toBe('导入单文件');
        expect(capturedConfirm!.message).toBe(
            '目标处已有 2 个同名文件，覆盖后不可撤销，是否继续？',
        );
        expect(mockFn(mockImportFiles)).toHaveBeenCalledTimes(1);

        await pressConfirm();
        await act(async () => {
            await flushPromises();
        });
        // 确认后同一份字节二次调用；跳过计数进 toast（非 UTF-8 明示）。
        expect(mockFn(mockImportFiles)).toHaveBeenCalledTimes(2);
        expect(mockFn(mockImportFiles)).toHaveBeenLastCalledWith({
            targetDir: '/sub',
            entries: [{relativePath: 'note.md', kind: 'file', bytes: fileBytes}],
            overwriteConfirmed: true,
        });
        expect(mockShowToast).toHaveBeenCalledWith(
            '已导入单文件，跳过 1 个非 UTF-8 文件',
            {kind: 'success'},
        );
    });

    it('T-MM4：单文件导入 picker 取消静默（无确认弹窗无 toast 无 core 调用）', async () => {
        mockFn(mockPickImportBytes).mockResolvedValue({ok: true as const, value: new Cancelled('user-stop')});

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
        expect(mockFn(mockImportFiles)).not.toHaveBeenCalled();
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
