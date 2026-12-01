/**
 * tests/G-5：vfs-file.manager / vfs.repository 真实单测（自 vfs-operations.service
 * 拆分）。纯 VFS 的 move/rename/create 断言走 VfsRepository，删除编排断言走
 * VfsFileManager.deleteEntry；会话 scope 的 userVfsTurn 编排在
 * user-vfs-turn.manager.test.ts。
 */
import type {VfsScope} from '@novel-master/core/vfs';
import {VfsRepository} from '@/lib/repository/vfs.repository';
import {VfsFileManager} from '@/lib/manager/vfs-file.manager';
import {asVfs, FakeVfs, makeRuntime, seededVfs} from './helpers/vfs-file-manager-fakes';

describe('vfs repository move/rename 冲突', () => {
    // core moveVfsPath 迁 Result 后，失败在 CLI/UI 边界抛 AppError（key=VFS_*），
    // 不再是旧 VfsError short code。
    it('文件改名目标已存在 → VFS_ALREADY_EXISTS 且双端内容不变', async () => {
        const vfs = seededVfs();
        const denied = await VfsRepository.rename(asVfs(vfs), '/a.md', '/b.md');
        expect(denied.ok).toBe(false);
        if (!denied.ok) {
            expect(denied.error).toMatchObject({name: 'VFS_ALREADY_EXISTS'});
        }
        expect(vfs.files.get('/a.md')).toBe('content-a');
        expect(vfs.files.get('/b.md')).toBe('content-b');
    });

    it('目录改名目标已存在（非空）→ VFS_ALREADY_EXISTS 且子树未动', async () => {
        const vfs = seededVfs();
        const deniedDir = await VfsRepository.rename(asVfs(vfs), '/old', '/target');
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
        const missing = await VfsRepository.rename(asVfs(vfs), '/missing.md', '/c.md');
        expect(missing.ok).toBe(false);
        if (!missing.ok) {
            expect(missing.error).toMatchObject({name: 'VFS_NOT_FOUND'});
        }
    });
});

describe('vfs repository move/rename 成功路径与路径边界', () => {
    it('文件改名：旧路径 NOT_FOUND、新路径内容保留', async () => {
        const vfs = seededVfs();
        await VfsRepository.rename(asVfs(vfs), '/a.md', '/renamed.md');
        expect(vfs.files.has('/a.md')).toBe(false);
        expect(vfs.files.get('/renamed.md')).toBe('content-a');
    });

    it('目录改名：子树路径整体 remap', async () => {
        const vfs = seededVfs();
        await VfsRepository.rename(asVfs(vfs), '/old', '/fresh');
        expect(vfs.files.has('/old/sub/note.md')).toBe(false);
        expect(vfs.files.get('/fresh/sub/note.md')).toBe('note');
        expect(vfs.dirs.has('/fresh/sub')).toBe(true);
    });

    it('目标路径带尾斜杠可归一化成功', async () => {
        const vfs = seededVfs();
        await VfsRepository.rename(asVfs(vfs), '/a.md', '/moved.md/');
        expect(vfs.files.get('/moved.md')).toBe('content-a');
    });

    it('createDirectory 去掉尾斜杠后再 mkdir', async () => {
        const vfs = new FakeVfs();
        await VfsRepository.createDirectory(asVfs(vfs), 'dir/');
        expect(vfs.mkdirCalls).toEqual(['dir']);
    });

    it('scopeRootPath 对各域返回统一逻辑根', () => {
        expect(VfsRepository.scopeRootPath({kind: 'global'})).toBe('/');
        expect(VfsRepository.scopeRootPath({kind: 'session', projectId: 'p1', sessionId: 's1'})).toBe('/');
    });
});

describe('vfs-file.manager 批量删除部分失败', () => {
    it('第二项删除失败：首项已生效、错误沿 Result 上行、剩余项未动', async () => {
        const vfs = seededVfs();
        vfs.files.set('/x.md', 'x');
        vfs.files.set('/y.md', 'y');
        vfs.failDelete.add('/y.md');
        const {runtime, deleteRulesCalls} = makeRuntime();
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
            const outcome = await VfsFileManager.deleteEntry({runtime, scope, vfs: asVfs(vfs), path, useUserVfsTurn: false});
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
        expect(deleteRulesCalls).toEqual([{scope, path: '/x.md'}]);
    });

    it('VFS 删除失败时不清理 worktree 规则；成功项才清理', async () => {
        const vfs = seededVfs();
        vfs.failDelete.add('/a.md');
        const {runtime, deleteRulesCalls} = makeRuntime();
        const scope = {
            kind: 'session',
            projectId: 'p1',
            sessionId: 's1',
        } as VfsScope;

        const denied = await VfsFileManager.deleteEntry({runtime, scope, vfs: asVfs(vfs), path: '/a.md', useUserVfsTurn: false});
        // 错误通道迁移后失败载荷沿 Result 接力（AppError：name=key、code=段号数字）。
        expect(denied.ok).toBe(false);
        if (!denied.ok) {
            expect(denied.error).toMatchObject({name: 'VFS_NOT_FOUND'});
        }
        expect(deleteRulesCalls).toEqual([]);

        await VfsFileManager.deleteEntry({runtime, scope, vfs: asVfs(vfs), path: '/b.md', useUserVfsTurn: false});
        expect(deleteRulesCalls).toEqual([{scope, path: '/b.md'}]);
    });

    it('useUserVfsTurn 时经 executeOp 发 rm 操作，成功后仍清 worktree', async () => {
        const vfs = seededVfs();
        const {runtime, executedOps, deleteRulesCalls} = makeRuntime();
        const scope = {
            kind: 'session',
            projectId: 'p1',
            sessionId: 's1',
        } as VfsScope;

        await VfsFileManager.deleteEntry({runtime, scope, vfs: asVfs(vfs), path: '/old', useUserVfsTurn: true, sessionId: 's1', recursive: false});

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

describe('vfs-file.manager reload 数据流（排序 + 孤儿过滤 + 行映射）', () => {
    /** worktree 行：/a 目录（规则开）、/b.md 文件（跟随）、/ghost 残留（VFS 已无）。 */
    function makeWorkplace(dirRule: unknown) {
        const rows = [
            {kind: 'dir' as const, path: '/a', ruleState: 'rule_on' as const},
            {kind: 'file' as const, path: '/b.md', inclusionMode: 'auto' as const, displayState: 'full' as const},
            {kind: 'file' as const, path: '/ghost', inclusionMode: 'auto' as const, displayState: 'full' as const},
        ];
        return {
            scope: {kind: 'session', projectId: 'p1', sessionId: 's1'},
            buildListRows: async () => ({ok: true as const, value: rows}),
            getDirRule: async () => ({ok: true as const, value: dirRule}),
        } as never;
    }

    it('VFS 是权威源：worktree 残留被滤掉，VFS-only 路径兜底成行，目录规则参与排序', async () => {
        const listEntries = [
            {path: '/b.md', kind: 'file' as const},
            {path: '/a', kind: 'directory' as const},
            {path: '/c.md', kind: 'file' as const},
        ];
        const vfs = {
            list: async () => ({ok: true as const, value: listEntries}),
        } as never;
        const labelByPath = new Map<string, string>();
        const loaded = await VfsFileManager.reloadRows({
            vfs,
            workplace: makeWorkplace({logicalPath: '/', sortField: 'name', sortOrder: 'asc', headCount: 0, tailCount: 1000, fillPolicy: 'header', ruleEnabled: true}),
            smartSortRule: null,
            path: '/',
            labelByPath,
        });
        expect(loaded.ok).toBe(true);
        if (!loaded.ok) {
            return;
        }
        const paths = loaded.value.rows.map(r => r.path);
        // /ghost 是 worktree 孤儿残留（VFS 无此路径），不渲染给用户。
        expect(paths).toEqual(['/a', '/b.md', '/c.md']);
        // 行映射：worktree 行带规则徽标与纳入 subtitle；VFS-only 兜底行用 label/末段名。
        expect(loaded.value.rows[0]).toMatchObject({path: '/a', kind: 'dir', ruleEnabled: true});
        expect(loaded.value.rows[1]).toMatchObject({path: '/b.md', kind: 'file'});
        expect(loaded.value.rows[1]!.subtitle).toContain('跟随');
        expect(loaded.value.rows[2]).toMatchObject({path: '/c.md', kind: 'file', name: 'c.md'});
        // worktree 行集合原样带回（行菜单元数据用）。
        expect(loaded.value.worktreeRows).toHaveLength(3);
    });

    it('list 失败沿 Result 上行，不产出行', async () => {
        const vfs = {
            list: async () => ({ok: false as const, error: new AppError('VFS_NOT_FOUND', {path: '/'})}),
        } as never;
        const loaded = await VfsFileManager.reloadRows({vfs, workplace: null, smartSortRule: null, path: '/', labelByPath: new Map()});
        expect(loaded.ok).toBe(false);
    });
});

describe('vfs-file.manager 规则守卫与迁移', () => {
    /** Fake workplace：只带上 setDirRule / renameRules 与 scope。 */
    function makeWorkplace() {
        const setDirRuleCalls: unknown[] = [];
        const renameCalls: {oldDir: string; newDir: string}[] = [];
        const workplace = {
            scope: {kind: 'session', projectId: 'p1', sessionId: 's1'} as VfsScope,
            setDirRule: async (input: unknown) => {
                setDirRuleCalls.push(input);
                return {ok: true as const, value: undefined};
            },
            renameRulesUnderLogicalPrefix: async (oldDir: string, newDir: string) => {
                renameCalls.push({oldDir, newDir});
            },
        };
        return {workplace: workplace as never, setDirRuleCalls, renameCalls};
    }

    it('toggleDirRuleEnabled：根目录不可关闭，返回 WORKPLACE_ROOT_RULE_LOCKED', async () => {
        const {workplace, setDirRuleCalls} = makeWorkplace();
        const denied = await VfsFileManager.toggleDirRuleEnabled(workplace, '/', true);
        expect(denied.ok).toBe(false);
        if (!denied.ok) {
            expect(denied.error).toMatchObject({name: 'WORKPLACE_ROOT_RULE_LOCKED'});
        }
        expect(setDirRuleCalls).toEqual([]);

        const toggled = await VfsFileManager.toggleDirRuleEnabled(workplace, '/docs', false);
        expect(toggled.ok).toBe(true);
        expect(toggled.ok && toggled.value).toBe(true);
        expect(setDirRuleCalls).toEqual([{logicalPath: '/docs', ruleEnabled: true}]);
    });

    it('renameEntry 目录改名迁移规则前缀（单条 UPDATE 口径）', async () => {
        const {workplace, renameCalls} = makeWorkplace();
        const {runtime} = makeRuntime();
        // migrateDirRename 已内联进 renameEntry：规则迁移的口径改由 renameEntry 的 isDir 分支驱动。
        const renamed = await VfsFileManager.renameEntry({runtime, vfs: asVfs(seededVfs()), workplace, useUserVfsTurn: false, oldPath: '/old', newPath: '/new', isDir: true});
        expect(renamed.ok).toBe(true);
        expect(renameCalls).toEqual([{oldDir: '/old', newDir: '/new'}]);
    });
});
