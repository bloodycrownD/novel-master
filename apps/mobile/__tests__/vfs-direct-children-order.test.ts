import {VfsDirectChildrenOrder} from '@/lib/logic/vfs/vfs-direct-children-order'

describe('sortOrphanEntries', () => {
    const parent = '/p';

    it('orders dirs before files in natural order by default', () => {
        const ordered = VfsDirectChildrenOrder.sortOrphanEntries([
            {path: `${parent}/b.md`, kind: 'file'},
            {path: `${parent}/a`, kind: 'dir'},
            {path: `${parent}/c.md`, kind: 'file'},
        ]);
        expect(ordered.map(e => e.path)).toEqual([`${parent}/a`, `${parent}/b.md`, `${parent}/c.md`]);
    });

    it('keeps mapped rows intact and returns the same objects in sorted order', () => {
        const dir = {path: `${parent}/x`, kind: 'dir' as const, extra: 1};
        const file = {path: `${parent}/a`, kind: 'file' as const, extra: 2};
        const ordered = VfsDirectChildrenOrder.sortOrphanEntries([file, dir]);
        expect(ordered).toEqual([dir, file]);
    });
});
