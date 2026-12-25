/**
 * VfsListManager 真实单测（原 vfs-list.manager 数据流锁）：有 workplace 的工作区
 * 子树一次 `VfsService.tree` 拿齐根条目元信息，智能排序规则编译后评估出规则视图
 * 再 listDir；无 workplace 宿主（全部文件页、技能详情页 meta 子树）走 `VfsService.ls`
 * + 客户端 orphan 排序。旧 vfs-entry.manager / vfs.repository / WorkplaceOpsService
 * 随单树路径模型与规则并入条目退役，对应旧用例已删。
 */
import {AppError, Result} from '@novel-master/core/common';
import type {VfsEntryMeta, VfsEntryRule} from '@novel-master/core/model/vfs';
import {Container} from '@/lib/container';
import {VfsListManager} from '@/lib/service/vfs/impl/vfs-list.service';

const DIR_RULE: VfsEntryRule = {kind: 'directory', enabled: true, sortField: 'name', sortOrder: 'asc', headCount: 0, tailCount: 1000, fillPolicy: 'header'};

/** 组装被测 list manager：vfsService / coreSmartSortRule 两槽登记假件后取 vfsList 行。 */
function makeListManager(vfsService: unknown, coreSmartSortRule: unknown = {queryByParams: async () => Result.ok([])}) {
    Container.register('vfsService', vfsService as never);
    Container.register('coreSmartSortRule', coreSmartSortRule as never);
    return Container.get('vfsList');
}

describe('VfsListManager reload 数据流（tree 一次拿齐 / vfsService.ls orphan 排序）', () => {
    const root = '/projects/p1/sessions/s1/workplace';

    function meta(path: string, kind: 'file' | 'directory', rule: VfsEntryRule): VfsEntryMeta {
        return {path, kind, mtimeMs: 0, version: 0, rule};
    }

    it('T-M2：有 workplace 时 reloadRows 只调一次 tree 并走智能排序评估，不调 ls', async () => {
        const tree = jest.fn(async () => Result.ok<readonly VfsEntryMeta[]>([
            meta(`${root}/a`, 'directory', DIR_RULE),
            meta(`${root}/b.md`, 'file', {kind: 'file', inclusionMode: 'auto'}),
        ]));
        const ls = jest.fn();
        const queryByParams = jest.fn(async () => Result.ok([]));
        const loaded = await makeListManager({tree, ls}, {queryByParams}).reloadRows({workplaceRootPath: root, path: root});
        expect(loaded.ok).toBe(true);
        expect(tree).toHaveBeenCalledTimes(1);
        expect(tree).toHaveBeenCalledWith(root);
        expect(queryByParams).toHaveBeenCalledTimes(1);
        expect(ls).not.toHaveBeenCalled();
        if (!loaded.ok) {
            return;
        }
        expect(loaded.value.map(row => row.path)).toEqual([`${root}/a`, `${root}/b.md`]);
    });

    it('行映射：评估顺序即行序，dir 行带文件数副标题与规则徽标，file 行带纳入 subtitle', async () => {
        const tree = jest.fn(async () => Result.ok<readonly VfsEntryMeta[]>([
            meta(`${root}/a`, 'directory', DIR_RULE),
            meta(`${root}/a/c.md`, 'file', {kind: 'file', inclusionMode: 'hide'}),
            meta(`${root}/b.md`, 'file', {kind: 'file', inclusionMode: 'hide'}),
        ]));
        const loaded = await makeListManager({tree, ls: jest.fn()}).reloadRows({workplaceRootPath: root, path: root});
        expect(loaded.ok).toBe(true);
        if (!loaded.ok) {
            return;
        }
        expect(loaded.value.map(row => row.path)).toEqual([`${root}/a`, `${root}/b.md`]);
        expect(loaded.value[0]).toMatchObject({path: `${root}/a`, kind: 'dir', ruleEnabled: true});
        expect(loaded.value[0]!.subtitle).toContain('1');
        expect(loaded.value[1]).toMatchObject({path: `${root}/b.md`, kind: 'file', inclusionMode: 'hide'});
        expect(loaded.value[1]!.subtitle).toContain('隐藏');
    });

    it('tree 失败沿 Result 上行，不产出行', async () => {
        const tree = jest.fn(async () => Result.err(new AppError('VFS_NOT_FOUND', {path: `${root}/missing`})));
        const loaded = await makeListManager({tree, ls: jest.fn()}).reloadRows({workplaceRootPath: root, path: '/missing'});
        expect(loaded.ok).toBe(false);
    });

    it('无 workplace：reload 走 vfsService.ls，行剥掉徽标与副标题（T-M3 行无徽标）', async () => {
        const ls = jest.fn(async () => Result.ok<readonly VfsEntryMeta[]>([
            meta('/b.md', 'file', {kind: 'file', inclusionMode: 'auto'}),
            meta('/a', 'directory', DIR_RULE),
        ]));
        const loaded = await makeListManager({ls, tree: jest.fn()}).reloadRows({path: '/'});
        expect(loaded.ok).toBe(true);
        if (!loaded.ok) {
            return;
        }
        // orphan 排序：目录在前（core WorkplaceEval 序）、文件在后；行剥掉工作区语义。
        expect(loaded.value.map(row => row.path)).toEqual(['/a', '/b.md']);
        expect(loaded.value[0]).toMatchObject({path: '/a', name: 'a', subtitle: '', badge: null});
        expect(loaded.value[1]).toMatchObject({path: '/b.md', name: 'b.md', subtitle: '', badge: null});
        expect(ls).toHaveBeenCalledTimes(1);
        expect(ls).toHaveBeenCalledWith('/');
    });

    it('vfsService.ls 失败沿 Result 上行，不产出行', async () => {
        const ls = jest.fn(async () => Result.err(new AppError('VFS_NOT_FOUND', {path: '/'})));
        const loaded = await makeListManager({ls, tree: jest.fn()}).reloadRows({path: '/'});
        expect(loaded.ok).toBe(false);
    });
});
