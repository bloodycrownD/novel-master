/**
 * tests/G-5：user-vfs-turn.manager 会话 scope 编排单测（自 vfs-operations.service
 * 拆分）。mock userVfsTurn 端口五方法记录参数，断言包装层的透明传参；op 构造
 * （write/fs/mv 工具映射、allocToolIds、save mapping）已收回 core internal，
 * 形状由 core 的 build-user-vfs-turn-op 测试锁。
 */
import {UserVfsTurnManager} from '@/lib/service/vfs/impl/user-vfs-turn.service';
import {asVfs, FakeVfs, makeRuntime, seededVfs} from './helpers/vfs-file-manager-fakes';

describe('user-vfs-turn 会话 scope 编排（mock userVfsTurn 端口）', () => {
    it('sessionCreateFile 透传 (path, content) 到端口 createFile', async () => {
        const {runtime, portCalls} = makeRuntime();
        await UserVfsTurnManager.sessionCreateFile(runtime, 's1', '/new.md', 'hello');
        expect(portCalls).toEqual([{sessionId: 's1', method: 'createFile', args: ['/new.md', 'hello']}]);
    });

    it('sessionCreateDirectory 去尾斜杠后透传到端口 mkdir', async () => {
        const {runtime, portCalls} = makeRuntime();
        await UserVfsTurnManager.sessionCreateDirectory(runtime, 's1', 'dir/');
        expect(portCalls).toEqual([{sessionId: 's1', method: 'mkdir', args: ['dir']}]);
    });

    it('sessionRenameFile 透传 (from, to) 到端口 rename', async () => {
        const {runtime, portCalls} = makeRuntime();
        await UserVfsTurnManager.sessionRenameFile({runtime, sessionId: 's1', oldPath: '/a.md', newPath: '/b/c.md'});
        expect(portCalls).toEqual([{sessionId: 's1', method: 'rename', args: ['/a.md', '/b/c.md']}]);
    });

    it('sessionSaveFile 把 {baseline, path, fileContentAtSave} 透传端口 save（内容相同与不同都照传）', async () => {
        const vfs = seededVfs();
        const {runtime, portCalls} = makeRuntime();

        await UserVfsTurnManager.sessionSaveFile({runtime, sessionId: 's1', vfs: asVfs(vfs), path: '/a.md', content: 'content-a'});
        expect(portCalls).toEqual([
            {sessionId: 's1', method: 'save', args: [{baseline: 'content-a', path: '/a.md', fileContentAtSave: 'content-a'}]},
        ]);

        await UserVfsTurnManager.sessionSaveFile({runtime, sessionId: 's1', vfs: asVfs(vfs), path: '/a.md', content: 'content-a2'});
        expect(portCalls[1]!.args[0]).toEqual({baseline: 'content-a', path: '/a.md', fileContentAtSave: 'content-a2'});
    });

    it('sessionSaveFile 外部漂移（lastKnownContent 与基线不一致）仍透传保存参数', async () => {
        const vfs = seededVfs();
        const {runtime, portCalls} = makeRuntime();
        await UserVfsTurnManager.sessionSaveFile({runtime, sessionId: 's1', vfs: asVfs(vfs), path: '/a.md', content: 'content-a2', lastKnownContent: 'stale'});
        expect(portCalls).toEqual([
            {sessionId: 's1', method: 'save', args: [{baseline: 'content-a', path: '/a.md', fileContentAtSave: 'content-a2'}]},
        ]);
    });

    it('executeSessionOp：run 返回 null（save no-op）直接成功返回，不触发后续分支', async () => {
        const {runtime} = makeRuntime();
        const result = await UserVfsTurnManager.executeSessionOp(runtime, 's1', async () => null);
        expect(result.ok).toBe(true);
    });
});
