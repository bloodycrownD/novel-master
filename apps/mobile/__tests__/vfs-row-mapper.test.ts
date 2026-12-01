import {type MappedVfsRow, VfsRowMapper} from '@/lib/vfs/vfs-row-mapper'
import {type WorkplaceDirEntry} from '@novel-master/core/workplace';

describe('vfs-row-mapper', () => {
    describe('pathWithLabels（面包屑逐段替换）', () => {
        it('项目/会话段用缓存名替换，未命中的段回退原文', () => {
            const cache = new Map([
                ['/projects/p1', '我的小说'],
                ['/projects/p1/sessions/s9', '第三章草稿'],
            ]);
            expect(VfsRowMapper.pathWithLabels('/projects/p1/sessions/s9/chapter.md', cache)).toBe(
                '/projects/我的小说/sessions/第三章草稿/chapter.md',
            );
        });

        it('无缓存时原样返回；根路径返回 /', () => {
            expect(VfsRowMapper.pathWithLabels('/projects/p1/sessions', new Map())).toBe(
                '/projects/p1/sessions',
            );
            expect(VfsRowMapper.pathWithLabels('/', new Map())).toBe('/');
        });
    });
    const dirEntry: WorkplaceDirEntry = {
        kind: 'dir',
        path: '/shared',
        mtimeMs: 0,
        rule: {logicalPath: '/shared', ruleEnabled: true, sortField: 'name', sortOrder: 'asc', headCount: 0, tailCount: 1000, fillPolicy: 'header'},
        fileCount: 3,
    };

    const fileEntryAuto: WorkplaceDirEntry = {
        kind: 'file',
        path: '/readme.md',
        mtimeMs: 0,
        inclusionMode: 'auto',
        displayState: 'full',
    };

    const fileEntryShow: WorkplaceDirEntry = {
        kind: 'file',
        path: '/visible.md',
        mtimeMs: 0,
        inclusionMode: 'show',
        displayState: 'full',
    };

    const fileEntryHide: WorkplaceDirEntry = {
        kind: 'file',
        path: '/hidden.md',
        mtimeMs: 0,
        inclusionMode: 'hide',
        displayState: 'hidden',
    };

    it('maps directory badge and file count subtitle', () => {
        const mapped = VfsRowMapper.mapDirEntry(dirEntry);
        expect(mapped.subtitle).toBe('3个文件');
        expect(mapped.badge).toEqual({label: '开启', tone: 'in'});
        expect(mapped.ruleEnabled).toBe(true);
    });

    it('patches directory rule badge without remapping the whole row', () => {
        const mapped = VfsRowMapper.mapDirEntry(dirEntry);
        const patched = VfsRowMapper.patchDirRuleRow(mapped, false);
        expect(patched.subtitle).toBe('3个文件');
        expect(patched.badge).toEqual({label: '关闭', tone: 'muted'});
        expect(patched.ruleEnabled).toBe(false);
    });

    it('maps directory rule off badge without count subtitle when zero files', () => {
        const off: WorkplaceDirEntry = {...dirEntry, rule: undefined, fileCount: 0};
        const mapped = VfsRowMapper.mapDirEntry(off);
        expect(mapped.subtitle).toBe('');
        expect(mapped.badge).toEqual({label: '关闭', tone: 'muted'});
        expect(mapped.ruleEnabled).toBe(false);
    });

    it('maps inherit file badge as follow tone without expanding display', () => {
        const mapped = VfsRowMapper.mapDirEntry(fileEntryAuto);
        expect(mapped.subtitle).toBe('跟随·全内容');
        expect(mapped.badge).toEqual({label: '跟随', tone: 'follow'});
        expect(mapped.inclusionMode).toBe('auto');
    });

    it('maps show file badge as in tone', () => {
        const mapped = VfsRowMapper.mapDirEntry(fileEntryShow);
        expect(mapped.badge).toEqual({label: '展示', tone: 'in'});
        expect(mapped.inclusionMode).toBe('show');
    });

    it('maps hide file badge as muted tone', () => {
        const mapped = VfsRowMapper.mapDirEntry(fileEntryHide);
        expect(mapped.badge).toEqual({label: '隐藏', tone: 'muted'});
        expect(mapped.inclusionMode).toBe('hide');
    });

    it('detects direct children', () => {
        expect(VfsRowMapper.isDirectChild('/', '/a.md')).toBe(true);
        expect(VfsRowMapper.isDirectChild('/', '/sub/a.md')).toBe(false);
    });

    it('maps plain vfs path file entry', () => {
        const mapped: MappedVfsRow = VfsRowMapper.mapVfsListEntry({path: '/new.md', kind: 'file'});
        expect(mapped.name).toBe('new.md');
        expect(mapped.subtitle).toBe('跟随·全内容');
        expect(mapped.inclusionMode).toBeUndefined();
    });

    it('maps vfs list directory entry', () => {
        const mapped = VfsRowMapper.mapVfsListEntry({path: '/drafts', kind: 'directory'});
        expect(mapped.kind).toBe('dir');
        expect(mapped.name).toBe('drafts');
        expect(mapped.subtitle).toBe('');
        expect(mapped.badge).toEqual({label: '关闭', tone: 'muted'});
        expect(mapped.badge?.label).not.toBe('跟随');
    });
});
