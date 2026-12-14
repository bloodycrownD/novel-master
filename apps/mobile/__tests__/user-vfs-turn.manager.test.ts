/**
 * tests/G-5：user-vfs-turn.manager 会话 scope 编排单测（自 vfs-operations.service
 * 拆分）。mock userVfsTurn 端口五方法记录参数，断言包装层的透明传参；op 构造
 * （write/fs/mv 工具映射、allocToolIds、save mapping）已收回 core internal，
 * 形状由 core 的 build-user-vfs-turn-op 测试锁。对象装配拍板后服务与仓储都改类、
 * 依赖改取值属性现取：假件填 fake-services 槽位，userVfsTurn 端口与单树 VFS
 * 登记为核心条目（每次组装即一代，install 清行缓存），再 new。
 */
import {CoreServices} from '@novel-master/core/registry';
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));
import {fakeServices} from '../test-utils/fake-services';
import {UserVfsTurnRepository} from '@/lib/repository/vfs/impl/user-vfs-turn.repository';
import {UserVfsTurnManager} from '@/lib/service/vfs/impl/user-vfs-turn.service';
import type {ProjectComposerStatusService} from '@/lib/service/projects/port/project-composer-status.port';
import {asVfs, FakeVfs, makeUserVfsTurnPort, seededVfs} from './helpers/vfs-file-manager-fakes';

/** 组装被测 manager：假件填槽（userVfsTurnRepository 真仓储 + 空 projectComposerStatus 假件 + 恒等 annotate store 假件），指定单树 VFS。 */
function makeManager(vfs: FakeVfs) {
    const {userVfsTurn, portCalls} = makeUserVfsTurnPort();
    const projectComposerStatus = {forSession: async () => []} as unknown as ProjectComposerStatusService;
    // annotateDraftRepository 假件：union 恒等回传投影（空投影 ∪ 空 store = 空，本套用例只盯端口透传）
    const annotateDraftRepository = {union: (projected: readonly unknown[]) => [...projected]};
    CoreServices.install({userVfsTurn, vfs: () => asVfs(vfs)});
    fakeServices('userVfsTurnRepository', new UserVfsTurnRepository());
    fakeServices('projectComposerStatusManager', projectComposerStatus);
    fakeServices('annotateDraftRepository', annotateDraftRepository);
    const manager = new UserVfsTurnManager();
    return {manager, portCalls};
}

describe('user-vfs-turn 会话 scope 编排（mock userVfsTurn 端口）', () => {
    it('sessionCreateFile 透传 (path, content) 到端口 createFile', async () => {
        const {manager, portCalls} = makeManager(seededVfs());
        await manager.sessionCreateFile('s1', '/new.md', 'hello');
        expect(portCalls).toEqual([{sessionId: 's1', method: 'createFile', args: ['/new.md', 'hello']}]);
    });

    it('sessionCreateDirectory 去尾斜杠后透传到端口 mkdir', async () => {
        const {manager, portCalls} = makeManager(seededVfs());
        await manager.sessionCreateDirectory('s1', 'dir/');
        expect(portCalls).toEqual([{sessionId: 's1', method: 'mkdir', args: ['dir']}]);
    });

    it('sessionRenameFile 透传 (from, to) 到端口 rename', async () => {
        const {manager, portCalls} = makeManager(seededVfs());
        await manager.sessionRenameFile({sessionId: 's1', oldPath: '/a.md', newPath: '/b/c.md'});
        expect(portCalls).toEqual([{sessionId: 's1', method: 'rename', args: ['/a.md', '/b/c.md']}]);
    });

    it('sessionSaveFile 把 {baseline, path, fileContentAtSave} 透传端口 save（内容相同与不同都照传）', async () => {
        const vfs = seededVfs();
        const {manager, portCalls} = makeManager(vfs);

        await manager.sessionSaveFile({sessionId: 's1', path: '/a.md', content: 'content-a'});
        expect(portCalls).toEqual([
            {sessionId: 's1', method: 'save', args: [{baseline: 'content-a', path: '/a.md', fileContentAtSave: 'content-a'}]},
        ]);

        await manager.sessionSaveFile({sessionId: 's1', path: '/a.md', content: 'content-a2'});
        expect(portCalls[1]!.args[0]).toEqual({baseline: 'content-a', path: '/a.md', fileContentAtSave: 'content-a2'});
    });

    it('sessionSaveFile 外部漂移（lastKnownContent 与基线不一致）仍透传保存参数', async () => {
        const vfs = seededVfs();
        const {manager, portCalls} = makeManager(vfs);
        await manager.sessionSaveFile({sessionId: 's1', path: '/a.md', content: 'content-a2', lastKnownContent: 'stale'});
        expect(portCalls).toEqual([
            {sessionId: 's1', method: 'save', args: [{baseline: 'content-a', path: '/a.md', fileContentAtSave: 'content-a2'}]},
        ]);
    });

    it('executeSessionOp：run 返回 null（save no-op）直接成功返回，不触发后续分支', async () => {
        const {manager} = makeManager(seededVfs());
        const result = await manager.executeSessionOp('s1', async () => null);
        expect(result.ok).toBe(true);
    });
});
