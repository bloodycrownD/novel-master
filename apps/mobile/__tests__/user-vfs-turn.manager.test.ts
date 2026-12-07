/**
 * tests/G-5：user-vfs-turn.manager 会话 scope 编排单测（自 vfs-operations.service
 * 拆分）。mock userVfsTurn 端口记录 op，断言 buildUserVfs*Op 的编排与透明传参。
 */
import {UserVfsTurnManager} from '@/lib/service/vfs/user-vfs-turn.service';
import {asVfs, FakeVfs, makeRuntime, seededVfs} from './helpers/vfs-file-manager-fakes';

describe('user-vfs-turn 会话 scope 编排（mock userVfsTurn 端口）', () => {
    it('sessionCreateFile 发 write（new-file）op 且透传 content', async () => {
        const {runtime, executedOps} = makeRuntime();
        await UserVfsTurnManager.sessionCreateFile(runtime, 's1', '/new.md', 'hello');
        expect(executedOps).toHaveLength(1);
        expect(executedOps[0]!.op.tools[0]).toMatchObject({
            name: 'write',
            input: {path: '/new.md', content: 'hello'},
        });
    });

    it('sessionCreateDirectory 去尾斜杠后发 mkdir op', async () => {
        const {runtime, executedOps} = makeRuntime();
        await UserVfsTurnManager.sessionCreateDirectory(runtime, 's1', 'dir/');
        expect(executedOps[0]!.op.tools[0]).toMatchObject({
            name: 'fs',
            input: {action: 'mkdir', path: 'dir'},
        });
    });

    it('sessionRenameFile 发 mv op（from/to 透传）', async () => {
        const {runtime, executedOps} = makeRuntime();
        await UserVfsTurnManager.sessionRenameFile({runtime, sessionId: 's1', oldPath: '/a.md', newPath: '/b/c.md'});
        expect(executedOps[0]!.op.tools[0]).toMatchObject({
            name: 'fs',
            input: {action: 'mv', from: '/a.md', to: '/b/c.md'},
        });
    });

    it('sessionSaveFile 内容无变化时 no-op（不执行 op）；有变化时执行', async () => {
        const vfs = seededVfs();
        const {runtime, executedOps} = makeRuntime();

        await UserVfsTurnManager.sessionSaveFile({runtime, sessionId: 's1', vfs: asVfs(vfs), path: '/a.md', content: 'content-a'});
        expect(executedOps).toHaveLength(0);

        await UserVfsTurnManager.sessionSaveFile({runtime, sessionId: 's1', vfs: asVfs(vfs), path: '/a.md', content: 'content-a2'});
        expect(executedOps).toHaveLength(1);
        expect(executedOps[0]!.op.tools.length).toBeGreaterThan(0);
    });

    it('sessionSaveFile 外部漂移（lastKnownContent 与基线不一致）仍执行保存', async () => {
        const vfs = seededVfs();
        const {runtime, executedOps} = makeRuntime();
        await UserVfsTurnManager.sessionSaveFile({runtime, sessionId: 's1', vfs: asVfs(vfs), path: '/a.md', content: 'content-a2', lastKnownContent: 'stale'});
        expect(executedOps).toHaveLength(1);
    });
});
