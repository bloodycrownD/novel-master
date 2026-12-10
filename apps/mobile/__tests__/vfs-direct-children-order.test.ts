import {WorkplaceOpsService} from '@novel-master/core/service/workplace';
import {VfsDirectChildrenOrder} from '@/lib/logic/vfs/vfs-direct-children-order'
import type {CompiledSmartSortRule} from '@novel-master/core/model/smart-sort-rule';
import {
    type WorkplaceDirRule,
} from '@novel-master/core/model/workplace';
import {DEFAULT_WORKPLACE_DIR_RULE} from '@novel-master/core/model/workplace';

describe('sortOrphanEntries', () => {
    const parent = '/p';

    it('orders dirs before files in natural order when no rule is set', () => {
        const ordered = VfsDirectChildrenOrder.sortOrphanEntries([
            {path: `${parent}/b.md`, kind: 'file'},
            {path: `${parent}/a`, kind: 'dir'},
            {path: `${parent}/c.md`, kind: 'file'},
        ], null, WorkplaceOpsService);
        expect(ordered.map(e => e.path)).toEqual([`${parent}/a`, `${parent}/b.md`, `${parent}/c.md`]);
    });

    it('reverses orphan path order when sortOrder is desc', () => {
        const ascRule: WorkplaceDirRule = {
            ...DEFAULT_WORKPLACE_DIR_RULE,
            sortOrder: 'asc',
        };
        const descRule: WorkplaceDirRule = {
            ...DEFAULT_WORKPLACE_DIR_RULE,
            sortOrder: 'desc',
        };
        const entries = [
            {path: `${parent}/orphan-a`, kind: 'file'} as const,
            {path: `${parent}/orphan-b`, kind: 'file'} as const,
        ];

        const asc = VfsDirectChildrenOrder.sortOrphanEntries(entries, ascRule, WorkplaceOpsService);
        const desc = VfsDirectChildrenOrder.sortOrphanEntries(entries, descRule, WorkplaceOpsService);

        expect(asc.map(e => e.path)).toEqual([`${parent}/orphan-a`, `${parent}/orphan-b`]);
        expect(desc.map(e => e.path)).toEqual([`${parent}/orphan-b`, `${parent}/orphan-a`]);
    });

    const smartDirRule: WorkplaceDirRule = {
        ...DEFAULT_WORKPLACE_DIR_RULE,
        sortField: 'smart',
    };
    const zhChapterRule: CompiledSmartSortRule = {
        ruleId: 'builtin-zh-chapter',
        name: '中文序号章节',
        regex: new RegExp(
            '第([0-9〇零一二两三四五六七八九十百千万壹贰叁肆伍陆柒捌玖拾佰仟]{1,12})(?:章|节|卷|回|集|部|篇)',
        ),
    };

    it('passes smart rules through to file orphan sort (ordinals before misses)', () => {
        const ordered = VfsDirectChildrenOrder.sortOrphanEntries(
            [
                {path: `${parent}/第三章.txt`, kind: 'file'},
                {path: `${parent}/公告.txt`, kind: 'file'},
                {path: `${parent}/第二章.txt`, kind: 'file'},
            ],
            smartDirRule,
            WorkplaceOpsService,
            [zhChapterRule],
        );
        // 命中序号按数值序在前（二=2 < 三=3）；未命中沉底。若未透传规则，
        // 自然排序（码位序 公516C < 第7B2C、三4E09 < 二4E8C）会得到
        // [公告, 第三章, 第二章]，与此断言区分。
        expect(ordered.map(e => e.path)).toEqual([
            `${parent}/第二章.txt`,
            `${parent}/第三章.txt`,
            `${parent}/公告.txt`,
        ]);
    });

    it('passes smart rules through to directory orphan sort', () => {
        const ordered = VfsDirectChildrenOrder.sortOrphanEntries(
            [
                {path: `${parent}/第三卷`, kind: 'dir'},
                {path: `${parent}/第十卷`, kind: 'dir'},
                {path: `${parent}/第二卷`, kind: 'dir'},
            ],
            smartDirRule,
            WorkplaceOpsService,
            [zhChapterRule],
        );
        expect(ordered.map(e => e.path)).toEqual([`${parent}/第二卷`, `${parent}/第三卷`, `${parent}/第十卷`]);
    });

    it('degrades smart sort to natural order when no rules are provided', () => {
        const ordered = VfsDirectChildrenOrder.sortOrphanEntries(
            [
                {path: `${parent}/公告.txt`, kind: 'file'},
                {path: `${parent}/第三章.txt`, kind: 'file'},
                {path: `${parent}/第二章.txt`, kind: 'file'},
            ],
            smartDirRule,
            WorkplaceOpsService,
        );
        // 无规则：序号无法提取，退化自然排序（码位序 公516C < 第7B2C、
        // 三4E09 < 二4E8C），与 smart 透传用例的输出互斥，锁住退化分支。
        expect(ordered.map(e => e.path)).toEqual([`${parent}/公告.txt`, `${parent}/第三章.txt`, `${parent}/第二章.txt`]);
    });

    it('keeps mapped rows intact and returns the same objects in sorted order', () => {
        const dir = {path: `${parent}/x`, kind: 'dir' as const, extra: 1};
        const file = {path: `${parent}/a`, kind: 'file' as const, extra: 2};
        const ordered = VfsDirectChildrenOrder.sortOrphanEntries([file, dir], null, WorkplaceOpsService);
        expect(ordered).toEqual([dir, file]);
    });
});
