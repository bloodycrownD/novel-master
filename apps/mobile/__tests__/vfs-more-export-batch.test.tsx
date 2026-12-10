/**
 * MEXP：多选态「更多 → 导出」的分流用例——没选（现状整目录 zip）/ 恰好一个文件
 * （单文件导出，与行菜单一致）/ 多项或含目录（选中项集合打一个 zip，paths 透传
 * core 的 exportZipOfPaths）。断言落在 VfsIoRepository.exportBytes 的调用参数上。
 *
 * 宿主只调 useVfsFileManager（不渲染 VfsFileManager 组件）：通过 actions.onRowLongPress
 * 勾选、toolbar.moreMenu.onSelect('export') 触发，观察 exportBytes 的收参。
 */
import {WorkplaceOpsService} from '@novel-master/core/service/workplace';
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
// vfsEntries 槽用真工厂 + 字面量假 deps（vfs/workplace 返回同一批 fake，
// listDir 断言不变）。
const mockExportBytes = jest.fn();
jest.mock('@/lib/service/registry', () => ({
    Services: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));
fakeServices('files', {unifiedToolTurnEnabled: () => false});
fakeServices('vfsApi', {pickImportBytes: jest.fn(), importBytes: jest.fn(), exportBytes: mockExportBytes});
fakeServices('vfsList', new VfsListManager({vfs: () => fakeVfs as never, workplace: () => fakeWorkplace as never, workplaceOps: WorkplaceOpsService}));
fakeServices('vfsEntries', new VfsEntryManager({
    workplace: () => fakeWorkplace as never,
    vfsRepo: createVfsRepository({vfs: () => fakeVfs as never, conn: {} as never, workplace: () => fakeWorkplace as never}),
    userVfsTurnManager: new UserVfsTurnManager({userVfsTurnRepo: createUserVfsTurnRepository({userVfsTurn: {} as never, vfs: () => fakeVfs as never}), projectComposerStatus: {forSession: async () => []} as never}),
    userVfsTurnRepo: createUserVfsTurnRepository({userVfsTurn: {} as never, vfs: () => fakeVfs as never}),
}));

import {Result} from '@novel-master/core/common';
import {Path} from '@novel-master/core/common';
import {VfsParts} from '@novel-master/core/service/vfs';
import {VfsRepositoryApi} from '@/lib/service/vfs/impl/vfs-repository.service';
import {createVfsRepository} from '@/lib/repository/vfs/impl/vfs.repository';
import {VfsListManager} from '@/lib/service/vfs/impl/vfs-list.service';
import {createUserVfsTurnRepository} from '@/lib/repository/vfs/impl/user-vfs-turn.repository';
import {VfsEntryManager} from '@/lib/service/vfs/impl/vfs-entry.service';
import {UserVfsTurnManager} from '@/lib/service/vfs/impl/user-vfs-turn.service';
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
