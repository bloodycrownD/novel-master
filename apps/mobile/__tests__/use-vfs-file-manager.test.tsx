/**
 * T-U3：useVfsFileManager 控制器 hook 的行为测试（Step 13）。
 * 覆盖 reload、批量删除、批量移动、改名、导入冲突 confirm 五条路径，外加
 * 「key 变化后 currentPath 回到根」回归锁（v1.5.30~33 的跨会话串目录教训：
 * hook 挂在带 key 的内层组件里，key 重挂即状态重置）。
 *
 * 渲染形态 = 宿主形态：测试宿主调 useVfsFileManager 再渲染 ui 纯组件，
 * 断言落在 fake vfs 的调用与渲染树（Alert / sheet / 弹窗捕获）上。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach, afterEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Alert} from 'react-native';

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
}));

jest.mock('../src/theme/ThemeProvider', () => ({
    useTheme: () => ({tokens: mockTokens}),
}));

// ui/batch、ui/badge 走 ui/theme/ThemeContext 取色（不经 ThemeProvider 壳），单独 mock。
jest.mock('../src/ui/theme/ThemeContext', () => ({
    useTheme: () => ({tokens: mockTokens}),
}));

jest.mock('../src/hooks/useDismissOverlaysOnBlur', () => ({
    useDismissOverlaysOnBlur: () => undefined,
}));

jest.mock('../src/components/chrome/ToastHost', () => ({
    useToast: () => ({showToast: mockShowToast}),
}));

type CapturedSheet = {
    onSelect: (action: string) => void;
    items: {action: string; label?: string}[];
};

let capturedEntityMenu: CapturedSheet | undefined;
let capturedMoreMenu: CapturedSheet | undefined;
let capturedImportSheet: CapturedSheet | undefined;

jest.mock('../src/components/sheet/BottomSheetMenu', () => ({
    BottomSheetMenu: ({
        visible,
        onSelect,
        items,
    }: {
        visible: boolean;
        onSelect: (action: string) => void;
        items: {action: string; label?: string}[];
    }) => {
        const actions = (items ?? []).map(item => item.action);
        if (visible && actions.some(a => a === 'rename' || a === 'delete')) {
            capturedEntityMenu = {onSelect, items};
        }
        if (visible && actions.some(a => a === 'create-file')) {
            capturedMoreMenu = {onSelect, items};
        }
        if (visible && actions.some(a => a === 'file' || a === 'zip')) {
            capturedImportSheet = {onSelect, items};
        }
        return null;
    },
}));

jest.mock('../src/components/sheet/DirectoryRuleSheet', () => ({
    DirectoryRuleSheet: () => null,
}));

/** 内联 prompt（改名/新建）：捕获 state 与 onSubmit。 */
let capturedPrompt: {defaultValue: string; onSubmit: (value: string) => Promise<void>} | undefined;

jest.mock('../src/ui/vfs-file-manager/VfsPromptModal', () => ({
    VfsPromptModal: ({state}: {state: {defaultValue: string; onSubmit: (value: string) => Promise<void>}}) => {
        capturedPrompt = state;
        return null;
    },
}));

/** 批量移动目标目录选择器：捕获 onConfirmDir（包装自 FileReferencePicker）。 */
let capturedMovePicker: {onConfirmDir: (targetDir: string) => void} | undefined;

jest.mock('../src/components/chat/FileReferencePicker', () => ({
    FileReferencePicker: ({visible, onConfirmDir}: {visible: boolean; onConfirmDir: (targetDir: string) => void}) => {
        if (visible) {
            capturedMovePicker = {onConfirmDir};
        }
        return null;
    },
}));

const mockRuntime = {
    // global 域删除的规则清理走 runtime.workplace(scope)；这里给个带空清理口的 stub。
    workplace: jest.fn(() => ({deleteRulesUnderLogicalPrefix: async () => ({ok: true as const, value: undefined})})),
    sessionKkv: {
        clearSession: jest.fn(async () => undefined),
        listKeys: jest.fn(async () => []),
    },
};

jest.mock('../src/hooks/useRuntime', () => ({
    useRuntime: () => mockRuntime,
}));

jest.mock('../src/lib/repository/vfs-io.repository', () => {
    const legacy = {
    importSingleFile: jest.fn(),
    exportSingleFile: jest.fn(),
    exportZip: jest.fn(),
    importZip: jest.fn(),
};
    return {
        ...legacy,
        VfsZipService: {exportZip: legacy.exportZip, importZip: legacy.importZip},
        VfsCharacterCardService: {import: jest.fn()},
        VfsSingleFileService: {exportFile: legacy.exportSingleFile, importFile: legacy.importSingleFile},
    };
});

import {VfsSingleFileService, VfsCharacterCardService} from '../src/lib/repository/vfs-io.repository';
import {VfsFileManager} from '../src/ui/vfs-file-manager/VfsFileManager';
import {useVfsFileManager, type VfsFileManagerHandle} from '../src/lib/hooks/useVfsFileManager';
import {AppError} from '@novel-master/core/errors';

/**
 * fake Vfs：list 按目录返回固定行；delete / renamePath 记录调用（global 域写路径
 * 直达 repository，断言最贴近真实 IO 形状）。
 */
const listByPath: Record<string, {path: string; kind: 'file' | 'directory'}[]> = {
    '/': [
        {path: '/sub', kind: 'directory'},
        {path: '/note.md', kind: 'file'},
    ],
    '/sub': [{path: '/sub/inner.md', kind: 'file'}],
};

const fakeVfs = {
    list: jest.fn(async (path: string) => ({ok: true as const, value: listByPath[path] ?? []})),
    // VfsMove.move 改名前会 read 源与目标判冲突：read 必须按「真实存在性」返回，
    // 否则目标恒 ok 会被当成 VFS_ALREADY_EXISTS 拦下。
    read: jest.fn(async (path: string) =>
        path === '/note.md' || path === '/sub/inner.md'
            ? {ok: true as const, value: {path, content: 'x', version: 1, mtimeMs: 0}}
            : {ok: false as const, error: new AppError('VFS_NOT_FOUND', {path})}),
    delete: jest.fn(async (_path: string, _options?: {recursive?: boolean}) => ({ok: true as const, value: undefined})),
    renamePath: jest.fn(async (_from: string, _to: string) => ({ok: true as const, value: undefined})),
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

function Host() {
    const fm = useVfsFileManager({
        scope: {kind: 'global'},
        vfs: fakeVfs as never,
        rootPath: '/',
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
        capturedEntityMenu = undefined;
        capturedMoreMenu = undefined;
        capturedImportSheet = undefined;
        capturedPrompt = undefined;
        capturedMovePicker = undefined;
        mockFn(VfsSingleFileService.importFile).mockReset();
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

    async function renderHost(): Promise<void> {
        await act(async () => {
            tree = TestRenderer.create(<Host />);
            await flushPromises();
        });
    }

    async function openRowMenu(name: string): Promise<void> {
        const btn = tree!.root.findByProps({testID: `vfs-row-menu-${name}`});
        await act(async () => {
            btn.props.onPress();
            await flushPromises();
        });
        expect(capturedEntityMenu).toBeDefined();
    }

    /** 长按进入批量并勾选该行。 */
    async function longPressRow(name: string): Promise<void> {
        const item = tree!.root.findByProps({testID: `vfs-row-item-${name}`});
        await act(async () => {
            item.props.onLongPress();
            await flushPromises();
        });
    }

    /** 取最近一次 Alert 的破坏性按钮并按下。 */
    function pressAlertButton(alertSpy: jest.SpiedFunction<typeof Alert.alert>, text: string): void {
        const buttons = alertSpy.mock.calls.at(-1)![2] as {
            text: string;
            style?: string;
            onPress?: () => void;
        }[];
        const target = buttons.find(b => b.text === text);
        expect(target).toBeDefined();
        target!.onPress!();
    }

    it('reload：挂载即 list 当前目录并渲染行', async () => {
        await renderHost();
        expect(fakeVfs.list).toHaveBeenCalledWith('/');
        // 目录行 + 文件行都在列表里。
        expect(tree!.root.findByProps({testID: 'vfs-row-item-sub'})).toBeDefined();
        expect(tree!.root.findByProps({testID: 'vfs-row-item-note.md'})).toBeDefined();
    });

    it('批量删除：长按进批量 → 确认 Alert → 逐项删除并刷新', async () => {
        const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        await renderHost();
        await longPressRow('note.md');

        // BatchBar 出现：删除按钮（ui/batch BatchBar 的 delete 图标钮）带无障碍标签。
        const deleteBtn = tree!.root.findAllByProps({accessibilityLabel: '删除'})[0];
        expect(deleteBtn).toBeDefined();
        await act(async () => {
            deleteBtn.props.onPress();
            await flushPromises();
        });
        expect(alertSpy).toHaveBeenCalledTimes(1);
        const [title, message] = alertSpy.mock.calls[0] as [string, string];
        expect(title).toBe('确认删除');
        expect(message).toContain('1');

        pressAlertButton(alertSpy, '删除');
        await settle(tree!);

        expect(fakeVfs.delete).toHaveBeenCalledWith('/note.md', {recursive: true});
        // 删除后批量态退出、列表刷新（list 再次以根目录调用）。
        expect(tree!.root.findAllByProps({accessibilityLabel: '删除'}).length).toBe(0);
        expect(mockFn(fakeVfs.list).mock.calls.at(-1)?.[0]).toBe('/');
    });

    it('批量移动：目标目录选择器确认后 rename 到目标目录', async () => {
        await renderHost();
        await longPressRow('note.md');

        // BatchBar 附加行的「移动」按钮开选择器。
        const moveBtn = tree!.root.findAll(node => node.props.children === '移动')[0];
        expect(moveBtn).toBeDefined();
        const pressable = (() => {
            let current: TestRenderer.ReactTestInstance | null = moveBtn;
            while (current && current.props.onPress == null) {
                current = current.parent;
            }
            return current;
        })();
        expect(pressable).toBeDefined();
        await act(async () => {
            pressable!.props.onPress();
            await flushPromises();
        });
        expect(capturedMovePicker).toBeDefined();

        await act(async () => {
            capturedMovePicker!.onConfirmDir('/sub');
            await flushPromises();
        });
        expect(fakeVfs.renamePath).toHaveBeenCalledWith('/note.md', '/sub/note.md');
        expect(mockShowToast).toHaveBeenCalledWith('已移动 1 项');
    });

    it('改名：行菜单 → 内联 prompt → rename 到同目录新名', async () => {
        await renderHost();
        await openRowMenu('note.md');

        await act(async () => {
            await capturedEntityMenu!.onSelect('rename');
            await flushPromises();
        });
        expect(capturedPrompt).toBeDefined();
        expect(capturedPrompt!.defaultValue).toBe('note.md');

        await act(async () => {
            await capturedPrompt!.onSubmit('renamed.md');
            await flushPromises();
        });
        expect(fakeVfs.renamePath).toHaveBeenCalledWith('/note.md', '/renamed.md');
        expect(mockFn(fakeVfs.list).mock.calls.at(-1)?.[0]).toBe('/');
    });

    it('导入冲突 confirm：needs-confirm 先 Alert，确认后才落库', async () => {
        const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        const confirmMock = jest.fn(async () => ({
            ok: true as const,
            value: {status: 'applied' as const, report: {}, skippedBinary: [] as string[]},
        }));
        mockFn(VfsSingleFileService.importFile).mockResolvedValue({
            ok: true,
            value: {
                status: 'needs-confirm',
                conflictCount: 2,
                fileName: 'note.md',
                confirm: confirmMock,
            },
        });

        await renderHost();
        await act(async () => {
            tree!.root.findByProps({testID: 'vfs-more-action'}).props.onPress();
            await flushPromises();
        });
        expect(capturedMoreMenu).toBeDefined();
        await act(async () => {
            capturedMoreMenu!.onSelect('import');
            await flushPromises();
        });
        expect(capturedImportSheet).toBeDefined();
        await act(async () => {
            capturedImportSheet!.onSelect('file');
            await flushPromises();
        });

        // 确认框带同名文件数；确认前不落库。
        expect(alertSpy).toHaveBeenCalledTimes(1);
        const [, message] = alertSpy.mock.calls[0] as [string, string];
        expect(message).toContain('2');
        expect(confirmMock).not.toHaveBeenCalled();

        pressAlertButton(alertSpy, '导入');
        await settle(tree!);
        expect(confirmMock).toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenCalledWith('已导入单文件');
    });

    it('角色卡导入失败：服务返回 err 弹 import_failed，不 reload 不出成功 toast', async () => {
        const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        mockFn(VfsCharacterCardService.import).mockResolvedValue({
            ok: false as const,
            error: new AppError('VFS_CHARACTER_CARD_UNRECOGNIZED', {detail: '坏卡片'}),
        });

        await renderHost();
        await act(async () => {
            tree!.root.findByProps({testID: 'vfs-more-action'}).props.onPress();
            await flushPromises();
        });
        expect(capturedMoreMenu).toBeDefined();
        await act(async () => {
            capturedMoreMenu!.onSelect('import');
            await flushPromises();
        });
        expect(capturedImportSheet).toBeDefined();
        await act(async () => {
            capturedImportSheet!.onSelect('character-card');
            await flushPromises();
        });

        // Alert 确认（角色卡导入确认文案）→ 服务 err → 弹「导入失败」并停在原状态。
        pressAlertButton(alertSpy, '导入');
        await settle(tree!);
        expect(mockFn(VfsCharacterCardService.import)).toHaveBeenCalledTimes(1);
        expect(mockShowToast).toHaveBeenCalledWith(expect.stringContaining('导入失败'));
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
            const fm = useVfsFileManager({scope: {kind: 'global'}, vfs: fakeVfs as never, rootPath: '/', onOpenFile: jest.fn()});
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
