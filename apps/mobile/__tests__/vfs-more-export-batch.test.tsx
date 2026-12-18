/**
 * MEXP：多选态「更多 → 导出」的分流用例——没选（现状整目录 zip）/ 恰好一个文件
 * （单文件导出，与行菜单一致）/ 多项或含目录（选中项集合打一个 zip，paths 透传
 * core 的 exportZip）。断言落在 vfsIoService.exportZip / exportFiles 与
 * vfsIoDocumentManager.saveExportBytes 的调用参数上。
 *
 * 宿主只调 useVfsFileManager（不渲染 VfsFileManager 组件）：通过 actions.onRowLongPress
 * 勾选、toolbar.moreMenu.onSelect('export') 触发，观察导出收参。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach, afterEach} from '@jest/globals';
import {fakeServices} from '../test-utils/fake-services';
import TestRenderer, {act} from 'react-test-renderer';
import {Completed, Result} from '@novel-master/core/common';

const mockShowToast = jest.fn();
const mockExportZip = jest.fn();
const mockExportFiles = jest.fn();
const mockSaveExportBytes = jest.fn();

jest.mock('@/lib/hooks/common/useDismissOverlaysOnBlur', () => ({
    useDismissOverlaysOnBlur: () => undefined,
}));

jest.mock('@/ui/toast/toast-context', () => ({
    useToast: () => ({showToast: mockShowToast}),
}));

jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));
fakeServices('files', {unifiedToolTurnEnabled: () => false});
fakeServices('vfsIoService', {exportZip: (...args: unknown[]) => mockExportZip(...args), exportFiles: (...args: unknown[]) => mockExportFiles(...args)});
fakeServices('vfsIoDocumentManager', {saveExportBytes: (...args: unknown[]) => mockSaveExportBytes(...args)});
// 列表装配替身：直接返回当前目录行，长按勾选与分流只看行集合。
const listRows = [
    {path: '/sub', name: 'sub', kind: 'dir', subtitle: '', badge: null, ruleEnabled: false},
    {path: '/note.md', name: 'note.md', kind: 'file', subtitle: '', badge: null, ruleEnabled: false, inclusionMode: 'auto'},
    {path: '/outline.md', name: 'outline.md', kind: 'file', subtitle: '', badge: null, ruleEnabled: false, inclusionMode: 'auto'},
];
fakeServices('vfsList', {reloadRows: jest.fn(async () => Result.ok(listRows))});

import {useVfsFileManager, type VfsFileManagerController} from '@/lib/hooks/vfs/useVfsFileManager';

function flushPromises(): Promise<void> {
    return new Promise(resolve => setImmediate(resolve));
}

describe('MEXP：多选态「更多 → 导出」分流', () => {
    let tree: TestRenderer.ReactTestRenderer | undefined;
    let fmCapture: VfsFileManagerController | undefined;
    const fakeVfs = {ls: jest.fn(async () => Result.ok([]))};

    function Host(): null {
        fmCapture = useVfsFileManager({vfs: fakeVfs as never, workplaceRootPath: '/', rootPath: '/', onOpenFile: jest.fn()});
        return null;
    }

    beforeEach(() => {
        mockShowToast.mockClear();
        mockExportZip.mockReset();
        mockExportFiles.mockReset();
        mockSaveExportBytes.mockReset();
        (mockExportZip as jest.Mock<(...args: unknown[]) => Promise<unknown>>).mockResolvedValue(Result.ok(new Uint8Array([1, 2, 3])));
        (mockExportFiles as jest.Mock<(...args: unknown[]) => Promise<unknown>>).mockResolvedValue(Result.ok({files: [{path: '/note.md', relativePath: 'note.md', content: 'x'}], directoryPaths: []}));
        (mockSaveExportBytes as jest.Mock<(...args: unknown[]) => Promise<unknown>>).mockResolvedValue(Result.ok(new Completed(undefined)));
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

    it('(a) 没选：沿用现状，导出当前目录整包 zip', async () => {
        await renderHost();
        await act(async () => {
            fmCapture!.toolbar.moreMenu!.onSelect('export');
            await flushPromises();
        });
        expect(mockExportZip).toHaveBeenCalledWith({baseDirectory: '/', paths: ['/']});
        expect(mockSaveExportBytes).toHaveBeenCalledWith(new Uint8Array([1, 2, 3]), 'workspace.zip');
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
        expect(mockExportFiles).toHaveBeenCalledWith({paths: ['/note.md']});
        expect(mockSaveExportBytes).toHaveBeenCalledWith(expect.any(Uint8Array), 'note.md');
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
        expect(mockExportZip).toHaveBeenCalledWith({baseDirectory: '/', paths: ['/note.md', '/outline.md']});
        expect(mockShowToast).toHaveBeenCalledWith('ZIP 已保存到所选位置', {kind: 'success'});
    });

    it('(c2) 只选了一个目录：按选中项集合打 zip（含目录即走多路径）', async () => {
        await renderHost();
        await longPress('/sub');
        expect(fmCapture!.batch.selectedCount).toBe(1);
        await act(async () => {
            fmCapture!.toolbar.moreMenu!.onSelect('export');
            await flushPromises();
        });
        expect(mockExportZip).toHaveBeenCalledWith({baseDirectory: '/', paths: ['/sub']});
    });
});
