/**
 * tests/G-5：vfs-list.manager / vfs-entry.manager / vfs.repository 真实单测（自
 * vfs-file.manager 拆分）。纯 VFS 的 move/rename/create 断言走 core 服务与
 * VfsRepository，删除编排断言走 VfsEntryManager.deleteEntry；会话 scope 的
 * userVfsTurn 编排在 user-vfs-turn.manager.test.ts。
 */
import {AppError} from '@novel-master/core/errors';
import {VfsMove} from '@novel-master/core/vfs';
import {type WorkplaceDirEntry, WorkplaceScope} from '@novel-master/core/workplace';
import type {VfsScope} from '@novel-master/core/vfs';
import {VfsRepository} from '@/lib/repository/impl/vfs.repository';
import {VfsListManager} from '@/lib/manager/vfs-list.manager';
import {VfsEntryManager} from '@/lib/manager/vfs-entry.manager';
import {asVfs, FakeVfs, makeRuntime, seededVfs} from './helpers/vfs-file-manager-fakes';

describe('vfs 改名/移动冲突（core VfsMove.move 直呼）', () => {
    // core moveVfsPath 迁 Result 后，失败在 CLI/UI 边界抛 AppError（key=VFS_*），
    // 不再是旧 VfsError short code。
    it('文件改名目标已存在 → VFS_ALREADY_EXISTS 且双端内容不变', async () => {
        const vfs = seededVfs();
        const denied = await VfsMove.move(asVfs(vfs), '/a.md', '/b.md');
        expect(denied.ok).toBe(false);
        if (!denied.ok) {
            expect(denied.error).toMatchObject({name: 'VFS_ALREADY_EXISTS'});
        }
        expect(vfs.files.get('/a.md')).toBe('content-a');
        expect(vfs.files.get('/b.md')).toBe('content-b');
    });

    it('目录改名目标已存在（非空）→ VFS_ALREADY_EXISTS 且子树未动', async () => {
        const vfs = seededVfs();
        const deniedDir = await VfsMove.move(asVfs(vfs), '/old', '/target');
        expect(deniedDir.ok).toBe(false);
        if (!deniedDir.ok) {
            expect(deniedDir.error).toMatchObject({name: 'VFS_ALREADY_EXISTS'});
        }
        expect(vfs.files.get('/old/sub/note.md')).toBe('note');
        expect(vfs.files.get('/target/keep.md')).toBe('keep');
        expect(vfs.files.has('/target/sub/note.md')).toBe(false);
    });

    it('rename 源不存在 → VFS_NOT_FOUND', async () => {
        const vfs = seededVfs();
        const missing = await VfsMove.move(asVfs(vfs), '/missing.md', '/c.md');
        expect(missing.ok).toBe(false);
        if (!missing.ok) {
            expect(missing.error).toMatchObject({name: 'VFS_NOT_FOUND'});
        }
    });
});

describe('vfs 改名成功路径与路径边界', () => {
    it('文件改名：旧路径 NOT_FOUND、新路径内容保留', async () => {
        const vfs = seededVfs();
        await VfsMove.move(asVfs(vfs), '/a.md', '/renamed.md');
        expect(vfs.files.has('/a.md')).toBe(false);
        expect(vfs.files.get('/renamed.md')).toBe('content-a');
    });

    it('目录改名：子树路径整体 remap', async () => {
        const vfs = seededVfs();
        await VfsMove.move(asVfs(vfs), '/old', '/fresh');
        expect(vfs.files.has('/old/sub/note.md')).toBe(false);
        expect(vfs.files.get('/fresh/sub/note.md')).toBe('note');
        expect(vfs.dirs.has('/fresh/sub')).toBe(true);
    });

    it('目标路径带尾斜杠可归一化成功', async () => {
        const vfs = seededVfs();
        await VfsMove.move(asVfs(vfs), '/a.md', '/moved.md/');
        expect(vfs.files.get('/moved.md')).toBe('content-a');
    });

    it('createDirectory 去掉尾斜杠后再 mkdir', async () => {
        const vfs = new FakeVfs();
        await VfsRepository.createDirectory(asVfs(vfs), 'dir/');
        expect(vfs.mkdirCalls).toEqual(['dir']);
    });

    it('WorkplaceScope.rootLogicalPath 对各域返回统一逻辑根', () => {
        expect(WorkplaceScope.rootLogicalPath({kind: 'global'})).toBe('/');
        expect(WorkplaceScope.rootLogicalPath({kind: 'session', projectId: 'p1', sessionId: 's1'})).toBe('/');
    });
});

describe('vfs-entry.manager 批量删除部分失败（ruleScope 同事务清理）', () => {
    it('第二项删除失败：首项已生效、错误沿 Result 上行、剩余项未动', async () => {
        const vfs = seededVfs();
        vfs.files.set('/x.md', 'x');
        vfs.files.set('/y.md', 'y');
        vfs.failDelete.add('/y.md');
        const {runtime} = makeRuntime();
        const scope = {
            kind: 'session',
            projectId: 'p1',
            sessionId: 's1',
        } as VfsScope;

        const batch = ['/x.md', '/y.md', '/a.md'];
        let failure: {ok: false; error: unknown} | undefined;
        for (const path of batch) {
            // 模拟文件管理器批量删除循环（fail-fast，失败中断批次；错误通道迁移
            // 四期后失败沿 Result 接力，不再 throw）。
            // eslint-disable-next-line no-await-in-loop
            const outcome = await VfsEntryManager.deleteEntry({runtime, scope, vfs: asVfs(vfs), path, useUserVfsTurn: false});
            if (!outcome.ok) {
                failure = outcome;
                break;
            }
        }

        expect(failure).toBeDefined();
        if (failure != null) {
            expect(failure.error).toMatchObject({name: 'VFS_NOT_FOUND'});
        }
        expect(vfs.files.has('/x.md')).toBe(false);
        expect(vfs.files.get('/a.md')).toBe('content-a');
        expect(vfs.files.get('/y.md')).toBe('y');
        // project/global 域删除把 scope 作为 ruleScope 传进 core（规则清理与删除
        // 同事务；fake vfs 只记录调用形态，事务回滚语义在 core 的 T-C5 锁）。
        expect(vfs.deleteCalls).toEqual([
            {path: '/x.md', options: {recursive: true, ruleScope: scope}},
            {path: '/y.md', options: {recursive: true, ruleScope: scope}},
        ]);
    });

    it('VFS 删除失败沿 Result 上行，不产生第二次删除调用', async () => {
        const vfs = seededVfs();
        vfs.failDelete.add('/a.md');
        const {runtime} = makeRuntime();
        const scope = {
            kind: 'session',
            projectId: 'p1',
            sessionId: 's1',
        } as VfsScope;

        const denied = await VfsEntryManager.deleteEntry({runtime, scope, vfs: asVfs(vfs), path: '/a.md', useUserVfsTurn: false});
        // 错误通道迁移后失败载荷沿 Result 接力（AppError：name=key、code=段号数字）。
        expect(denied.ok).toBe(false);
        if (!denied.ok) {
            expect(denied.error).toMatchObject({name: 'VFS_NOT_FOUND'});
        }
        // 失败路径同样携带 ruleScope（core 事务内规则清理随删除一起回滚）。
        expect(vfs.deleteCalls).toEqual([{path: '/a.md', options: {recursive: true, ruleScope: scope}}]);

        await VfsEntryManager.deleteEntry({runtime, scope, vfs: asVfs(vfs), path: '/b.md', useUserVfsTurn: false});
        expect(vfs.deleteCalls[1]).toEqual({path: '/b.md', options: {recursive: true, ruleScope: scope}});
    });

    it('useUserVfsTurn 时经 executeOp 发 rm 操作，成功后仍清 worktree 规则', async () => {
        const vfs = seededVfs();
        const {runtime, executedOps, deleteRulesCalls} = makeRuntime();
        const scope = {
            kind: 'session',
            projectId: 'p1',
            sessionId: 's1',
        } as VfsScope;

        await VfsEntryManager.deleteEntry({runtime, scope, vfs: asVfs(vfs), path: '/old', useUserVfsTurn: true, sessionId: 's1', recursive: false});

        expect(executedOps).toHaveLength(1);
        expect(executedOps[0]!.sessionId).toBe('s1');
        expect(executedOps[0]!.op.tools).toEqual([
            {
                id: expect.any(String),
                name: 'fs',
                input: {action: 'rm', path: '/old', recursive: false},
            },
        ]);
        expect(deleteRulesCalls).toEqual([{scope, path: '/old'}]);
    });
});

describe('vfs-list.manager reload 数据流（listDir 一次拿齐 / vfs.list orphan 排序）', () => {
    /** 有 workplace 的 fake：listDir 返回排序后的直接子项；旧口子留着断言零调用。 */
    function makeWorkplace(entries: WorkplaceDirEntry[]) {
        const listDir = jest.fn(async () => ({ok: true as const, value: entries}));
        const buildListRows = jest.fn(async () => ({ok: true as const, value: []}));
        const getDirRule = jest.fn(async () => ({ok: true as const, value: null}));
        const workplace = {
            scope: {kind: 'session', projectId: 'p1', sessionId: 's1'},
            listDir,
            buildListRows,
            getDirRule,
        };
        return {workplace: workplace as never, listDir, buildListRows, getDirRule};
    }

    it('T-M2：有 workplace 时 reloadRows 只调一次 listDir，不调 vfs.list / buildListRows', async () => {
        const {workplace, listDir, buildListRows, getDirRule} = makeWorkplace([
            {kind: 'file', path: '/b.md', mtimeMs: 0, inclusionMode: 'auto', displayState: 'full'},
            {kind: 'dir', path: '/a', mtimeMs: 0, rule: undefined, fileCount: 2},
        ]);
        const vfs = {list: jest.fn()} as never;
        const loaded = await VfsListManager.reloadRows({vfs, workplace, path: '/', labelByPath: new Map()});
        expect(loaded.ok).toBe(true);
        expect(listDir).toHaveBeenCalledTimes(1);
        expect(listDir).toHaveBeenCalledWith('/');
        expect(vfs.list as jest.Mock).not.toHaveBeenCalled();
        expect(buildListRows).not.toHaveBeenCalled();
        expect(getDirRule).not.toHaveBeenCalled();
    });

    it('行映射：listDir 顺序即行序，dir 行带文件数副标题与规则徽标，file 行带纳入 subtitle', async () => {
        const {workplace} = makeWorkplace([
            {kind: 'dir', path: '/a', mtimeMs: 0, rule: {logicalPath: '/a', ruleEnabled: true, sortField: 'name', sortOrder: 'asc', headCount: 0, tailCount: 1000, fillPolicy: 'header'}, fileCount: 5},
            {kind: 'file', path: '/b.md', mtimeMs: 0, inclusionMode: 'hide', displayState: 'filename'},
        ]);
        const loaded = await VfsListManager.reloadRows({vfs: {} as never, workplace, path: '/', labelByPath: new Map()});
        expect(loaded.ok).toBe(true);
        if (!loaded.ok) {
            return;
        }
        // listDir 的返回顺序原样落成行序（排序在 core 已完成，mobile 不再重排）。
        expect(loaded.value.map(r => r.path)).toEqual(['/a', '/b.md']);
        expect(loaded.value[0]).toMatchObject({path: '/a', kind: 'dir', ruleEnabled: true});
        expect(loaded.value[0]!.subtitle).toContain('5');
        expect(loaded.value[1]).toMatchObject({path: '/b.md', kind: 'file'});
        expect(loaded.value[1]!.subtitle).toContain('隐藏');
        expect(loaded.value[1]!.inclusionMode).toBe('hide');
    });

    it('listDir 失败沿 Result 上行，不产出行', async () => {
        const workplace = {
            scope: {kind: 'session', projectId: 'p1', sessionId: 's1'},
            listDir: async () => ({ok: false as const, error: new AppError('VFS_NOT_FOUND', {path: '/missing'})}),
        } as never;
        const loaded = await VfsListManager.reloadRows({vfs: {} as never, workplace, path: '/missing', labelByPath: new Map()});
        expect(loaded.ok).toBe(false);
    });

    it('无 workplace：reload 走 vfs.list，行剥掉徽标与副标题（T-M3 行无徽标）', async () => {
        const listEntries = [
            {path: '/b.md', kind: 'file' as const},
            {path: '/a', kind: 'directory' as const},
            {path: '/合成目录', kind: 'directory' as const, label: '我的小说'},
        ];
        const vfs = {list: jest.fn(async () => ({ok: true as const, value: listEntries}))} as never;
        const labelByPath = new Map<string, string>();
        const loaded = await VfsListManager.reloadRows({vfs, workplace: null, path: '/', labelByPath});
        expect(loaded.ok).toBe(true);
        if (!loaded.ok) {
            return;
        }
        // orphan 排序：目录在前（core WorkplaceEval locale 序）、文件在后。
        expect(loaded.value.map(r => r.path)).toEqual(['/合成目录', '/a', '/b.md']);
        // 行剥掉工作区语义：subtitle 与徽标为空，展示名仍用 label / 末段。
        expect(loaded.value[0]).toMatchObject({path: '/合成目录', name: '我的小说', subtitle: '', badge: null});
        expect(loaded.value[1]).toMatchObject({path: '/a', name: 'a', subtitle: '', badge: null});
        expect(loaded.value[2]).toMatchObject({path: '/b.md', name: 'b.md', subtitle: '', badge: null});
        // 面包屑名字缓存仍来自 list 的合成目录行。
        expect(labelByPath.get('/合成目录')).toBe('我的小说');
        expect(vfs.list as jest.Mock).toHaveBeenCalledTimes(1);
    });

    it('vfs.list 失败沿 Result 上行，不产出行', async () => {
        const vfs = {
            list: async () => ({ok: false as const, error: new AppError('VFS_NOT_FOUND', {path: '/'})}),
        } as never;
        const loaded = await VfsListManager.reloadRows({vfs, workplace: null, path: '/', labelByPath: new Map()});
        expect(loaded.ok).toBe(false);
    });
});

describe('vfs-entry.manager 规则守卫与迁移（T-M10：迁移失败提示）', () => {
    /** Fake workplace：setDirRule / renameRules 与 scope；renameRules 可注入失败。 */
    function makeWorkplace(options?: {renameRulesFails?: boolean}) {
        const setDirRuleCalls: unknown[] = [];
        const renameCalls: {oldDir: string; newDir: string}[] = [];
        const workplace = {
            scope: {kind: 'session', projectId: 'p1', sessionId: 's1'} as VfsScope,
            setDirRule: async (input: unknown) => {
                setDirRuleCalls.push(input);
                return {ok: true as const, value: undefined};
            },
            renameRules: async (oldDir: string, newDir: string) => {
                renameCalls.push({oldDir, newDir});
                if (options?.renameRulesFails) {
                    return {ok: false as const, error: new AppError('WORKPLACE_INVALID_RULE_ROW', {detail: '规则迁移失败'})};
                }
                return {ok: true as const, value: undefined};
            },
        };
        return {workplace: workplace as never, setDirRuleCalls, renameCalls};
    }

    it('toggleDirRuleEnabled：根目录不可关闭，返回 WORKPLACE_ROOT_RULE_LOCKED', async () => {
        const {workplace, setDirRuleCalls} = makeWorkplace();
        const denied = await VfsEntryManager.toggleDirRuleEnabled(workplace, '/', true);
        expect(denied.ok).toBe(false);
        if (!denied.ok) {
            expect(denied.error).toMatchObject({name: 'WORKPLACE_ROOT_RULE_LOCKED'});
        }
        expect(setDirRuleCalls).toEqual([]);

        const toggled = await VfsEntryManager.toggleDirRuleEnabled(workplace, '/docs', false);
        expect(toggled.ok).toBe(true);
        expect(toggled.ok && toggled.value).toBe(true);
        expect(setDirRuleCalls).toEqual([{logicalPath: '/docs', ruleEnabled: true}]);
    });

    it('renameEntry 目录改名迁移规则前缀（单条 UPDATE 口径）', async () => {
        const {workplace, renameCalls} = makeWorkplace();
        const {runtime} = makeRuntime();
        // migrateDirRename 已内联进 renameEntry：规则迁移的口径改由 renameEntry 的 isDir 分支驱动。
        const renamed = await VfsEntryManager.renameEntry({runtime, vfs: asVfs(seededVfs()), workplace, useUserVfsTurn: false, oldPath: '/old', newPath: '/new', isDir: true});
        expect(renamed.ok).toBe(true);
        expect(renameCalls).toEqual([{oldDir: '/old', newDir: '/new'}]);
    });

    it('T-M10：目录改名后规则迁移失败时提示（notify）且改名不被推翻', async () => {
        const {workplace, renameCalls} = makeWorkplace({renameRulesFails: true});
        const {runtime} = makeRuntime();
        const notified: string[] = [];
        const renamed = await VfsEntryManager.renameEntry({runtime, vfs: asVfs(seededVfs()), workplace, useUserVfsTurn: false, oldPath: '/old', newPath: '/new', isDir: true, notify: message => notified.push(message)});
        // 改名本体已成功（vfs 已生效），规则迁移失败只提示、不报错。
        expect(renamed.ok).toBe(true);
        expect(renameCalls).toEqual([{oldDir: '/old', newDir: '/new'}]);
        expect(notified).toHaveLength(1);
        expect(notified[0]).toContain('操作失败');
    });

    it('T-M10：规则迁移成功时不出提示', async () => {
        const {workplace} = makeWorkplace();
        const {runtime} = makeRuntime();
        const notified: string[] = [];
        const renamed = await VfsEntryManager.renameEntry({runtime, vfs: asVfs(seededVfs()), workplace, useUserVfsTurn: false, oldPath: '/old', newPath: '/new', isDir: true, notify: message => notified.push(message)});
        expect(renamed.ok).toBe(true);
        expect(notified).toEqual([]);
    });

    it('T-M10：userVfsTurn 删除后规则清理失败时提示、删除仍成功', async () => {
        const vfs = seededVfs();
        const {runtime} = makeRuntime({deleteRulesFails: true});
        const scope = {kind: 'session', projectId: 'p1', sessionId: 's1'} as VfsScope;
        const notified: string[] = [];
        const deleted = await VfsEntryManager.deleteEntry({runtime, scope, vfs: asVfs(vfs), path: '/old', useUserVfsTurn: true, sessionId: 's1', notify: message => notified.push(message)});
        // userVfsTurn 写入通道不经 VfsService.delete 事务：删除已生效，规则清理
        // 失败降级为提示（不报删除失败）。
        expect(deleted.ok).toBe(true);
        expect(notified).toHaveLength(1);
        expect(notified[0]).toContain('操作失败');
    });
});
