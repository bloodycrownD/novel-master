/**
 * tests/G-5：vfs-list.manager / vfs-entry.manager / vfs.repository 真实单测（自
 * vfs-file.manager 拆分）。纯 VFS 的 move/rename/create 断言走 core workplaceOps
 * 行与 vfsRepository 仓储行，删除编排断言走 vfsEntries 行的 deleteEntry；会话域的
 * userVfsTurn 编排在 user-vfs-turn.manager.test.ts。三个 manager 均经「登记假件
 * 后取行」装配（spec §测试；原工厂直调随「不许工厂函数造对象」退役）。
 */
import {AppError} from '@novel-master/core/common';
import {type WorkplaceDirEntry} from '@novel-master/core/model/workplace';
import {type WorkplacePort} from '@novel-master/core/service/workplace';
import {CoreServices} from '@novel-master/core/registry';
import {Container} from '@/lib/container';
import {asVfs, FakeVfs, makeUserVfsTurnPort, makeWorkplace, seededVfs} from './helpers/vfs-file-manager-fakes';

/** workplace 假件形态：对象装配后消费方经 Container.get('workplace') 拿服务实例（rootPath 是每个方法的首参）；makeWorkplace 工厂形态仅剩 deleteRules 补偿回调这一处自用。 */
type WorkplaceFake = WorkplacePort | ((rootPath: string) => WorkplacePort);

/** 组装被测 entry manager：假件逐名登记（核心行 vfs / workplaceAt / userVfsTurn + 手机端条目 workplace 与假件行），实例经 vfsEntries 行取（spec §测试）。 */
function makeEntryManager(vfs: FakeVfs, workplace: WorkplaceFake, rulesCleanup?: {fail?: boolean; rootPath?: string}) {
    const {userVfsTurn, portCalls} = makeUserVfsTurnPort(rulesCleanup ? {rulesCleanupFails: rulesCleanup.fail, onRulesCleanup: path => void ((typeof workplace === 'function' ? workplace(rulesCleanup.rootPath ?? '/') : workplace) as unknown as {deleteRules: (p: string) => unknown}).deleteRules(path)} : undefined);
    // 真仓储/manager 行的类内取值属性在调用时现取：假核心行喂给 vfsRepository / userVfsTurnRepository，
    // 假手机端行喂给 vfsEntries / userVfsTurnManager；annotateDraftRepository 最小 union 透传
    // （状态条投影只做 chip 合并，本套件不断言批注草稿）。
    CoreServices.register('vfs', (() => asVfs(vfs)) as never);
    CoreServices.register('workplaceAt', workplace as never);
    CoreServices.register('userVfsTurnService', userVfsTurn as never);
    Container.register('workplace', workplace as never);
    Container.register('projectComposerStatusManager', {forSession: async () => []} as never);
    Container.register('annotateDraftRepository', {union: (attachments: readonly unknown[]) => attachments} as never);
    const manager = Container.get('vfsEntries');
    return {manager, portCalls};
}

/** 组装被测 list manager：vfs / workplace 条目假件登记后取 vfsList 行（workplaceOps 走核心真行）。 */
function makeListManager(vfs: unknown, workplace: WorkplaceFake) {
    Container.register('vfs', (() => vfs) as never);
    Container.register('workplace', workplace as never);
    return Container.get('vfsList');
}

describe('vfs 改名/移动冲突（core WorkplaceOpsService.migrateRulesForRename 直呼）', () => {
    // core moveVfsPath 迁 Result 后，失败在 CLI/UI 边界抛 AppError（key=VFS_*），
    // 不再是旧 VfsError short code。
    it('文件改名目标已存在 → VFS_ALREADY_EXISTS 且双端内容不变', async () => {
        const vfs = seededVfs();
        // vfs 已不进参数（workplace 域不引 vfs 域）：假 vfs 登记成核心行，编排体经取件口现取。
        CoreServices.register('vfs', (() => asVfs(vfs)) as never);
        const denied = await CoreServices.get('workplaceOpsService').migrateRulesForRename({workplace: null, oldPath: '/a.md', newPath: '/b.md'});
        expect(denied.ok).toBe(false);
        if (!denied.ok) {
            expect(denied.error).toMatchObject({name: 'VFS_ALREADY_EXISTS'});
        }
        expect(vfs.files.get('/a.md')).toBe('content-a');
        expect(vfs.files.get('/b.md')).toBe('content-b');
    });

    it('目录改名目标已存在（非空）→ VFS_ALREADY_EXISTS 且子树未动', async () => {
        const vfs = seededVfs();
        CoreServices.register('vfs', (() => asVfs(vfs)) as never);
        const deniedDir = await CoreServices.get('workplaceOpsService').migrateRulesForRename({workplace: null, oldPath: '/old', newPath: '/target'});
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
        CoreServices.register('vfs', (() => asVfs(vfs)) as never);
        const missing = await CoreServices.get('workplaceOpsService').migrateRulesForRename({workplace: null, oldPath: '/missing.md', newPath: '/c.md'});
        expect(missing.ok).toBe(false);
        if (!missing.ok) {
            expect(missing.error).toMatchObject({name: 'VFS_NOT_FOUND'});
        }
    });
});

describe('vfs 改名成功路径与路径边界', () => {
    it('文件改名：旧路径 NOT_FOUND、新路径内容保留', async () => {
        const vfs = seededVfs();
        CoreServices.register('vfs', (() => asVfs(vfs)) as never);
        expect((await CoreServices.get('workplaceOpsService').migrateRulesForRename({workplace: null, oldPath: '/a.md', newPath: '/renamed.md'})).ok).toBe(true);
        expect(vfs.files.has('/a.md')).toBe(false);
        expect(vfs.files.get('/renamed.md')).toBe('content-a');
    });

    it('目录改名：子树路径整体 remap', async () => {
        const vfs = seededVfs();
        CoreServices.register('vfs', (() => asVfs(vfs)) as never);
        expect((await CoreServices.get('workplaceOpsService').migrateRulesForRename({workplace: null, oldPath: '/old', newPath: '/fresh'})).ok).toBe(true);
        expect(vfs.files.has('/old/sub/note.md')).toBe(false);
        expect(vfs.files.get('/fresh/sub/note.md')).toBe('note');
        expect(vfs.dirs.has('/fresh/sub')).toBe(true);
    });

    it('目标路径带尾斜杠可归一化成功', async () => {
        const vfs = seededVfs();
        CoreServices.register('vfs', (() => asVfs(vfs)) as never);
        expect((await CoreServices.get('workplaceOpsService').migrateRulesForRename({workplace: null, oldPath: '/a.md', newPath: '/moved.md/'})).ok).toBe(true);
        expect(vfs.files.get('/moved.md')).toBe('content-a');
    });

    it('createDirectory 去掉尾斜杠后再 mkdir', async () => {
        const vfs = new FakeVfs();
        // 真 vfsRepository 行 + 假核心 vfs 行（vfsParts / workplaceOps 走核心真行）。
        CoreServices.register('vfs', (() => asVfs(vfs)) as never);
        await Container.get('vfsRepository').createDirectory('dir/');
        expect(vfs.mkdirCalls).toEqual(['dir']);
    });
});

describe('vfs-entry.manager 批量删除部分失败（cleanupRules 同事务清理）', () => {
    it('第二项删除失败：首项已生效、错误沿 Result 上行、剩余项未动', async () => {
        const vfs = seededVfs();
        vfs.files.set('/x.md', 'x');
        vfs.files.set('/y.md', 'y');
        vfs.failDelete.add('/y.md');
        const {manager} = makeEntryManager(vfs, makeWorkplace().workplace);

        const batch = ['/x.md', '/y.md', '/a.md'];
        let failure: {ok: false; error: unknown} | undefined;
        for (const path of batch) {
            // 模拟文件管理器批量删除循环（fail-fast，失败中断批次；错误通道迁移
            // 四期后失败沿 Result 接力，不再 throw）。
            // eslint-disable-next-line no-await-in-loop
            const outcome = await manager.deleteEntry({path, useUserVfsTurn: false});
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
        // 删除把 cleanupRules 传进 core（规则行与 VFS 行同一绝对路径坐标系，
        // 清理前缀即被删路径；fake vfs 只记录调用形态，事务回滚语义在 core 的 T-C5 锁）。
        expect(vfs.deleteCalls).toEqual([
            {path: '/x.md', options: {recursive: true, cleanupRules: true}},
            {path: '/y.md', options: {recursive: true, cleanupRules: true}},
        ]);
    });

    it('VFS 删除失败沿 Result 上行，不产生第二次删除调用', async () => {
        const vfs = seededVfs();
        vfs.failDelete.add('/a.md');
        const {manager} = makeEntryManager(vfs, makeWorkplace().workplace);

        const denied = await manager.deleteEntry({path: '/a.md', useUserVfsTurn: false});
        // 错误通道迁移后失败载荷沿 Result 接力（AppError：name=key、code=段号数字）。
        expect(denied.ok).toBe(false);
        if (!denied.ok) {
            expect(denied.error).toMatchObject({name: 'VFS_NOT_FOUND'});
        }
        // 失败路径同样携带 cleanupRules（core 事务内规则清理随删除一起回滚）。
        expect(vfs.deleteCalls).toEqual([{path: '/a.md', options: {recursive: true, cleanupRules: true}}]);

        await manager.deleteEntry({path: '/b.md', useUserVfsTurn: false});
        expect(vfs.deleteCalls[1]).toEqual({path: '/b.md', options: {recursive: true, cleanupRules: true}});
    });

    it('useUserVfsTurn 时经端口补偿编排发删除（recursive 透传），规则清理一体完成', async () => {
        const vfs = seededVfs();
        const {workplace, deleteRulesCalls} = makeWorkplace();
        const {manager, portCalls} = makeEntryManager(vfs, workplace, {rootPath: '/projects/p1/sessions/s1/workplace'});

        await manager.deleteEntry({path: '/old', useUserVfsTurn: true, sessionId: 's1', workplaceRootPath: '/projects/p1/sessions/s1/workplace', recursive: false});

        // rm 工具形状（fs/action=rm/path/recursive）由 core 的 build-user-vfs-turn-op 测试锁；R4 起删除走补偿编排（删后补 deleteRules 一体）。
        expect(portCalls).toEqual([{sessionId: 's1', method: 'deleteEntryWithRulesCleanup', args: ['/old', false]}]);
        expect(deleteRulesCalls).toEqual([{rootPath: '/projects/p1/sessions/s1/workplace', path: '/old'}]);
    });
});

describe('vfs-list.manager reload 数据流（listDir 一次拿齐 / vfs.list orphan 排序）', () => {
    /** 有 workplace 的 fake（服务实例形态，rootPath 首参口径）：listDir(rootPath, dir) 返回排序后的直接子项；旧口子留着断言零调用。 */
    function makeListWorkplace(entries: WorkplaceDirEntry[]) {
        const listDir = jest.fn(async (_rootPath: string, dir: string) => ({ok: true as const, value: entries}));
        const buildListRows = jest.fn(async () => ({ok: true as const, value: []}));
        const getDirRule = jest.fn(async () => ({ok: true as const, value: null}));
        const workplace = {
            rootPath: '/projects/p1/sessions/s1/workplace',
            listDir,
            buildListRows,
            getDirRule,
        } as unknown as WorkplacePort;
        return {workplace, listDir, buildListRows, getDirRule};
    }

    it('T-M2：有 workplace 时 reloadRows 只调一次 listDir，不调 vfs.list / buildListRows', async () => {
        const {workplace, listDir, buildListRows, getDirRule} = makeListWorkplace([
            {kind: 'file', path: '/b.md', relativePath: 'b.md', mtimeMs: 0, inclusionMode: 'auto', displayState: 'full'},
            {kind: 'dir', path: '/a', relativePath: 'a', mtimeMs: 0, rule: undefined, fileCount: 2},
        ]);
        const vfs = {list: jest.fn()} as never;
        const loaded = await makeListManager(vfs, workplace).reloadRows({workplaceRootPath: '/projects/p1/sessions/s1/workplace', path: '/', labelByPath: new Map()});
        expect(loaded.ok).toBe(true);
        expect(listDir).toHaveBeenCalledTimes(1);
        // rootPath 是 workplace 方法首参（对象装配拍板：调用点按根上传），dir 是浏览目录。
        expect(listDir).toHaveBeenCalledWith('/projects/p1/sessions/s1/workplace', '/');
        expect(vfs.list as jest.Mock).not.toHaveBeenCalled();
        expect(buildListRows).not.toHaveBeenCalled();
        expect(getDirRule).not.toHaveBeenCalled();
    });

    it('行映射：listDir 顺序即行序，dir 行带文件数副标题与规则徽标，file 行带纳入 subtitle', async () => {
        const {workplace} = makeListWorkplace([
            {kind: 'dir', path: '/a', relativePath: 'a', mtimeMs: 0, rule: {dirPath: '/a', ruleEnabled: true, sortField: 'name', sortOrder: 'asc', headCount: 0, tailCount: 1000, fillPolicy: 'header'}, fileCount: 5},
            {kind: 'file', path: '/b.md', relativePath: 'b.md', mtimeMs: 0, inclusionMode: 'hide', displayState: 'filename'},
        ]);
        const loaded = await makeListManager({} as never, workplace).reloadRows({workplaceRootPath: '/projects/p1/sessions/s1/workplace', path: '/', labelByPath: new Map()});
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
        const workplace = (() => ({
            rootPath: '/projects/p1/sessions/s1/workplace',
            listDir: async () => ({ok: false as const, error: new AppError('VFS_NOT_FOUND', {path: '/missing'})}),
        })) as unknown as (rootPath: string) => WorkplacePort;
        const loaded = await makeListManager({} as never, workplace).reloadRows({workplaceRootPath: '/projects/p1/sessions/s1/workplace', path: '/missing', labelByPath: new Map()});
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
        const loaded = await makeListManager(vfs, makeWorkplace().workplace).reloadRows({path: '/', labelByPath});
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
        const loaded = await makeListManager(vfs, makeWorkplace().workplace).reloadRows({path: '/', labelByPath: new Map()});
        expect(loaded.ok).toBe(false);
    });
});

describe('vfs-entry.manager 规则守卫与迁移（T-M10：迁移失败提示）', () => {
    /** Fake workplace（服务实例形态，rootPath 首参口径）：setDirRule(rootPath, input) / renameRules(oldPrefix, newPrefix)；renameRules 可注入失败。 */
    function makeRuleWorkplace(options?: {renameRulesFails?: boolean}) {
        const setDirRuleCalls: {rootPath: string; input: unknown}[] = [];
        const renameCalls: {oldDir: string; newDir: string}[] = [];
        const workplace = {
            rootPath: '/',
            setDirRule: async (rootPath: string, input: unknown) => {
                setDirRuleCalls.push({rootPath, input});
                return {ok: true as const, value: undefined};
            },
            renameRules: async (oldDir: string, newDir: string) => {
                renameCalls.push({oldDir, newDir});
                if (options?.renameRulesFails) {
                    return {ok: false as const, error: new AppError('WORKPLACE_INVALID_RULE_ROW', {detail: '规则迁移失败'})};
                }
                return {ok: true as const, value: undefined};
            },
        } as unknown as WorkplacePort;
        return {workplace, setDirRuleCalls, renameCalls};
    }

    it('toggleDirRuleEnabled：根目录不可关闭，返回 WORKPLACE_ROOT_RULE_LOCKED', async () => {
        const {workplace, setDirRuleCalls} = makeRuleWorkplace();
        const {manager} = makeEntryManager(seededVfs(), workplace);
        const denied = await manager.toggleDirRuleEnabled('/', '/', true);
        expect(denied.ok).toBe(false);
        if (!denied.ok) {
            expect(denied.error).toMatchObject({name: 'WORKPLACE_ROOT_RULE_LOCKED'});
        }
        expect(setDirRuleCalls).toEqual([]);

        const toggled = await manager.toggleDirRuleEnabled('/', '/docs', false);
        expect(toggled.ok).toBe(true);
        expect(toggled.ok && toggled.value).toBe(true);
        // rootPath 首参随调用上传，规则输入原样进 core。
        expect(setDirRuleCalls).toEqual([{rootPath: '/', input: {dirPath: '/docs', ruleEnabled: true}}]);
    });

    it('renameEntry 目录改名迁移规则前缀（单条 UPDATE 口径）', async () => {
        const {workplace, renameCalls} = makeRuleWorkplace();
        const {manager} = makeEntryManager(seededVfs(), workplace);
        // migrateDirRename 已内联进 renameEntry：规则迁移的口径改由 renameEntry 的 isDir 分支驱动。
        const renamed = await manager.renameEntry({workplaceRootPath: '/', useUserVfsTurn: false, oldPath: '/old', newPath: '/new', isDir: true});
        expect(renamed.ok).toBe(true);
        expect(renameCalls).toEqual([{oldDir: '/old', newDir: '/new'}]);
    });

    it('T-M10：目录改名规则迁移失败时沿 err 回传（改名本体不被推翻）', async () => {
        const {workplace, renameCalls} = makeRuleWorkplace({renameRulesFails: true});
        const {manager} = makeEntryManager(seededVfs(), workplace);
        const notified: string[] = [];
        const renamed = await manager.renameEntry({workplaceRootPath: '/', useUserVfsTurn: false, oldPath: '/old', newPath: '/new', isDir: true, notify: message => notified.push(message)});
        // R4 migrateRulesForRename 进核心：迁移失败沿 Result.err 回传、不推翻改名
        // （改名本体已生效，报错文案映射归 hook），notify 不再被 manager 调用。
        expect(renamed.ok).toBe(false);
        expect(renameCalls).toEqual([{oldDir: '/old', newDir: '/new'}]);
        expect(notified).toHaveLength(0);
    });

    it('T-M10：规则迁移成功时不出提示', async () => {
        const {workplace} = makeRuleWorkplace();
        const {manager} = makeEntryManager(seededVfs(), workplace);
        const notified: string[] = [];
        const renamed = await manager.renameEntry({workplaceRootPath: '/', useUserVfsTurn: false, oldPath: '/old', newPath: '/new', isDir: true, notify: message => notified.push(message)});
        expect(renamed.ok).toBe(true);
        expect(notified).toEqual([]);
    });

    it('T-M10：userVfsTurn 删除的补偿编排一体完成规则清理，清理失败沿 err 回传', async () => {
        const vfs = seededVfs();
        const {workplace} = makeWorkplace();
        const {manager} = makeEntryManager(vfs, workplace, {fail: true});
        const notified: string[] = [];
        const deleted = await manager.deleteEntry({path: '/old', useUserVfsTurn: true, sessionId: 's1', workplaceRootPath: '/projects/p1/sessions/s1/workplace', notify: message => notified.push(message)});
        // R4 补偿编排进核心（删后补 deleteRules 一体）：清理失败沿 Result.err 回传
        // （删除本体已生效，报错映射归 hook），notify 不再被 manager 调用。
        expect(deleted.ok).toBe(false);
        expect(notified).toHaveLength(0);
    });
});

/**
 * 批量移动的目的地与拦截语义（原 lib/manager/vfs-move-path 工具函数迁核心层后的
 * 等价锁，vfs-path-interface §8.3）：目的地 = 目标目录 + 源 basename（Path.join），
 * 自交与祖先拦截 = Path.hasPrefix（目标落在任一源之下或与源相等）。
 */
describe('vfs-entry.manager 批量移动（moveBatch 语义锁）', () => {
    /** moveBatch 的最小参数：notify 收进数组供断言（工厂直调形态）。 */
    function moveBatchOf(vfs: FakeVfs, paths: readonly string[], targetDir: string) {
        const {manager} = makeEntryManager(vfs, makeWorkplace().workplace);
        const notified: string[] = [];
        const params = {
            paths,
            targetDir,
            kindByPath: new Map(paths.map(p => [p, vfs.dirs.has(p) ? 'dir' as const : 'file' as const])),
            dirPathSet: new Set(vfs.dirs),
            currentPath: '/',
            notify: (message: string) => notified.push(message),
        };
        return {manager, params, notified};
    }

    it('文件移入目录保留 basename：/chap/a.md → /out/a.md', async () => {
        const vfs = seededVfs();
        vfs.files.set('/chap/a.md', 'a');
        vfs.dirs.add('/out');
        const {manager, params} = moveBatchOf(vfs, ['/chap/a.md'], '/out');
        const result = await manager.moveBatch(params);
        expect(result).toEqual({moved: 1, skipped: 0});
        expect(vfs.files.has('/chap/a.md')).toBe(false);
        expect(vfs.files.get('/out/a.md')).toBe('a');
    });

    it('目录整树移入另一目录：/old → /other/old（子树随迁）', async () => {
        const vfs = seededVfs();
        vfs.dirs.add('/other');
        const {manager, params} = moveBatchOf(vfs, ['/old'], '/other');
        const result = await manager.moveBatch(params);
        expect(result).toEqual({moved: 1, skipped: 0});
        expect(vfs.files.has('/old/sub/note.md')).toBe(false);
        expect(vfs.files.get('/other/old/sub/note.md')).toBe('note');
    });

    it('移入根：保留 basename 落在根（/chap/x.md → /x.md），不被祖先拦截', async () => {
        const vfs = seededVfs();
        vfs.files.set('/chap/x.md', 'x');
        const {manager, params} = moveBatchOf(vfs, ['/chap/x.md'], '/');
        const result = await manager.moveBatch(params);
        expect(result).toEqual({moved: 1, skipped: 0});
        expect(vfs.files.get('/x.md')).toBe('x');
    });

    it('目标落在源子树被拦：计 skipped 并提示，不产生移动', async () => {
        const vfs = seededVfs();
        const {manager, params, notified} = moveBatchOf(vfs, ['/old'], '/old/sub');
        const result = await manager.moveBatch(params);
        expect(result).toEqual({moved: 0, skipped: 1});
        expect(notified).toHaveLength(1);
        expect(vfs.files.get('/old/sub/note.md')).toBe('note');
    });

    it('目标等于源自身同样被拦（hasPrefix 等值分支）', async () => {
        const vfs = seededVfs();
        const {manager, params, notified} = moveBatchOf(vfs, ['/old'], '/old');
        const result = await manager.moveBatch(params);
        expect(result).toEqual({moved: 0, skipped: 1});
        expect(notified).toHaveLength(1);
        expect(vfs.files.get('/old/sub/note.md')).toBe('note');
    });
});
