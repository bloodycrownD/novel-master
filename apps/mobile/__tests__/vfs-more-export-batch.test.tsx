/**
 * MEXP：多选态「更多 → 导出」的分流用例——没选（现状整目录 zip）/ 恰好一个文件
 * （单文件导出，与行菜单一致）/ 多项或含目录（选中项集合打一个 zip，paths 透传
 * core 的 exportZipOfPaths）。断言落在 VfsIoRepository.exportBytes 的调用参数上。
 *
 * 宿主只调 useVfsFileManager（不渲染 VfsFileManager 组件）：通过 actions.onRowLongPress
 * 勾选、toolbar.moreMenu.onSelect('export') 触发，观察 exportBytes 的收参。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach, afterEach} from '@jest/globals';
import {fakeServices} from '../test-utils/fake-services';
import TestRenderer, {act} from 'react-test-renderer';

const mockShowToast = jest.fn();

jest.mock('@/lib/hooks/common/useDismissOverlaysOnBlur', () => ({
    useDismissOverlaysOnBlur: () => undefined,
}));

jest.mock('@/ui/toast/toast-context', () => ({
    useToast: () => ({showToast: mockShowToast}),
}));

// vfs 三个子 hook 已切登记行：vfsApi 槽的 exportBytes 是断言替身；vfsList /
// vfsEntries 槽用真类零参构造（依赖经取值属性现取登记行），vfs 槽给 factory
// 形态的字面量假件（核心 vfs 行仍是「造实例的函数」，reloadRows 现取时调用，
// 返回同一批 fake），workplace 槽给实例形态假件（核心 workplace 行已真化为
// DefaultWorkplaceService 实例，listDir(workplaceRootPath, path) 根路径逐方法
// 上传——对象装配整改后的形态；登记见下方 fakeWorkplace 声明之后），listDir
// 断言不变。
const mockExportBytes = jest.fn();
jest.mock('@/lib/service/registry', () => ({
    Services: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));
fakeServices('files', {unifiedToolTurnEnabled: () => false});
fakeServices('vfsApi', {pickImportBytes: jest.fn(), importBytes: jest.fn(), exportBytes: mockExportBytes});
fakeServices('vfs', () => fakeVfs as never);
fakeServices('vfsList', new VfsListManager());
fakeServices('vfsEntries', new VfsEntryManager());

import {Result} from '@novel-master/core/common';
import {Path} from '@novel-master/core/common';
import {VfsListManager} from '@/lib/service/vfs/impl/vfs-list.service';
import {VfsEntryManager} from '@/lib/service/vfs/impl/vfs-entry.service';
import {useVfsFileManager, type VfsFileManagerController} from '@/lib/hooks/vfs/useVfsFileManager';

/** 带 workplace 的 reload 行（WorkplaceDirEntry 形状：目录行 + 文件行）。 */
const listDirRows: {kind: 'dir' | 'file'; path: string; mtimeMs: number; rule?: undefined; fileCount?: number; inclusionMode?: 'auto'; displayState?: 'full'}[] = [
    {kind: 'dir', path: '/sub', mtimeMs: 0, rule: undefined, fileCount: 1},
    {kind: 'file', path: '/note.md', mtimeMs: 0, inclusionMode: 'auto', displayState: 'full'},
    {kind: 'file', path: '/outline.md', mtimeMs: 0, inclusionMode: 'auto', displayState: 'full'},
];

const fakeVfs = {list: jest.fn(async () => ({ok: true as const, value: []})), relativePath: (path: string, base: string) => Path.relative(base, path)};
// relativePath 参照点 = 服务 rootPath；本套件 rootPath 固定 '/'。
const fakeWorkplace = {rootPath: '/', listDir: jest.fn(async () => ({ok: true as const, value: listDirRows})), relativePath: (path: string) => Path.relative('/', path)};
// workplace 槽登记在 fakeWorkplace 声明之后：行值是实例本身（急切求值），放前面
// 会把声明前的 undefined 填进槽（原 factory 形态靠惰性箭头绕开声明顺序，实例形态
// 没有这层间接，必须后置）。
fakeServices('workplace', fakeWorkplace as never);

function flushPromises(): Promise<void> {
    return new Promise(resolve => setImmediate(resolve));
}

/** exportBytes 的 jest 替身引用（vfsApi 槽的 jest.fn）。 */
const exportBytesMock = mockExportBytes as jest.MockedFunction<typeof mockExportBytes>;

describe('MEXP：多选态「更多 → 导出」分流', () => {
    let tree: TestRenderer.ReactTestRenderer | undefined;
    let fmCapture: VfsFileManagerController | undefined;

    function Host(): null {
        fmCapture = useVfsFileManager({vfs: fakeVfs as never, workplace: fakeWorkplace as never, rootPath: '/', onOpenFile: jest.fn()});
        return null;
    }

    beforeEach(() => {
        mockShowToast.mockClear();
        fakeVfs.list.mockClear();
        fakeWorkplace.listDir.mockClear();
        exportBytesMock.mockReset();
        exportBytesMock.mockResolvedValue(Result.ok('saved' as const));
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

    async function renderHost(): Promise<void> {
        await act(async () => {
            tree = TestRenderer.create(<Host />);
            await flushPromises();
        });
    }

    /** 长按勾选（首个长按进批量态并勾上该行，后续长按为勾选切换）。 */
    async function longPress(path: string): Promise<void> {
        await act(async () => {
            fmCapture!.actions.onRowLongPress(path);
            await flushPromises();
        });
    }

    /** 最近一次 exportBytes 调用的参数对象。 */
    function lastExportCall(): Record<string, unknown> {
        const calls = exportBytesMock.mock.calls;
        expect(calls.length).toBeGreaterThanOrEqual(1);
        return calls.at(-1)![0] as Record<string, unknown>;
    }

    it('(a) 没选：沿用现状，导出当前目录整包 zip（不带 paths）', async () => {
        await renderHost();
        await act(async () => {
            fmCapture!.toolbar.moreMenu!.onSelect('export');
            await flushPromises();
        });
        const params = lastExportCall();
        expect(params).toEqual(expect.objectContaining({format: 'zip', path: '/'}));
        expect('paths' in params).toBe(false);
        expect(mockShowToast).toHaveBeenCalledWith('ZIP 已保存到所选位置', {kind: 'success'});
    });

    it('(b) 恰好选了一个文件：单文件导出（与行菜单一致）', async () => {
        await renderHost();
        await longPress('/note.md');
        expect(fmCapture!.batch.selectedCount).toBe(1);
        await act(async () => {
            fmCapture!.toolbar.moreMenu!.onSelect('export');
            await flushPromises();
        });
        const params = lastExportCall();
        expect(params).toEqual(expect.objectContaining({format: 'file', path: '/note.md'}));
        expect('paths' in params).toBe(false);
        expect(mockShowToast).toHaveBeenCalledWith('文件已保存到所选位置', {kind: 'success'});
    });

    it('(c1) 多项：选中项集合打成一个 zip，paths 透传（基准目录为当前目录）', async () => {
        await renderHost();
        await longPress('/note.md');
        await longPress('/outline.md');
        expect(fmCapture!.batch.selectedCount).toBe(2);
        await act(async () => {
            fmCapture!.toolbar.moreMenu!.onSelect('export');
            await flushPromises();
        });
        const params = lastExportCall();
        expect(params).toEqual(expect.objectContaining({format: 'zip', path: '/'}));
        const paths = params.paths as readonly string[];
        expect(paths).toHaveLength(2);
        expect(paths).toEqual(expect.arrayContaining(['/note.md', '/outline.md']));
    });

    it('(c2) 只选了一个目录：按选中项集合打 zip（含目录即走多路径）', async () => {
        await renderHost();
        await longPress('/sub');
        expect(fmCapture!.batch.selectedCount).toBe(1);
        await act(async () => {
            fmCapture!.toolbar.moreMenu!.onSelect('export');
            await flushPromises();
        });
        expect(lastExportCall()).toEqual(expect.objectContaining({format: 'zip', path: '/', paths: ['/sub']}));
    });
});
