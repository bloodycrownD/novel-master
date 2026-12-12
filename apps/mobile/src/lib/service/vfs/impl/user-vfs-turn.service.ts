/**
 * 会话 scope 用户 VFS 操作服务实现：core userVfsTurn 会话操作的编排壳（新建/
 * 改名/保存，锚点 diff；写盘即时），core 能力一律经 userVfsTurnRepo 仓储行
 * （spec §3.2 #13）。依赖为取值属性经登记表现取（Services.get），不持
 * runtime。端口面见 `../port/user-vfs-turn.port.ts`。
 */
import {Result} from '@novel-master/core/common';
import {Services} from '@/lib/service/registry';
import {ChatComposerDraft} from '@/lib/logic/chat/composer-draft';
import type {UserVfsTurnExecuteResult} from '@novel-master/core/service/chat';
import type {ExecuteSessionUserVfsOpOptions, SessionRenameFileParams, SessionSaveFileParams, UserVfsTurnService} from '../port/user-vfs-turn.port';

export class UserVfsTurnManager implements UserVfsTurnService {
    private get userVfsTurnRepo() { return Services.get('userVfsTurnRepo'); }
    private get projectComposerStatusManager() { return Services.get('projectComposerStatusManager'); }
    private get annotateDraftRepo() { return Services.get('annotateDraftRepo'); }

    /**
   * 经 userVfsTurnRepo 执行 core 合一操作；失败沿 `Result.err` 接力（错误通道迁移
   * 四期），调用方 UI 事件收口 formatError → toast。默认成功后轻量投影状态条。
   * `run` 返回 `null`（save 的 no-op：内容无变化）时直接成功返回，不刷新状态条。
   */
    async executeSessionOp(sessionId: string, run: () => Promise<UserVfsTurnExecuteResult | null>, options: ExecuteSessionUserVfsOpOptions = {}): Promise<Result<void, unknown>> {
        const result = await run();
        if (result == null) {
            return Result.ok(undefined);
        }
        if (!result.ok) {
            return Result.err(result.error);
        }
        if (options.skipComposerStatusRefresh) {
            return Result.ok(undefined);
        }
        await this.refreshComposerStatus(sessionId);
        return Result.ok(undefined);
    }

    /** 批次结束后补一次状态条投影（仅 annotate，无净 diff）。 */
    // nm-style: keep-public — 同批注草稿投影单点；内联会把 compose 状态条刷新散进各编排口
    async refreshComposerStatus(sessionId: string): Promise<void> {
        const attachments = await this.projectComposerStatusManager.forSession(sessionId);
        ChatComposerDraft.applyComposerStatusAttachmentsReplace({sessionId, attachments, annotateDraft: this.annotateDraftRepo});
    }

    /** 会话 scope：新建文件经 userVfsTurnRepo（core 合一 createFile）。 */
    // nm-style: keep-public — vfs-file.manager.test.ts 直接 import 断言；file-manager 集成测试以模块接缝 mock，测试锁名
    sessionCreateFile(sessionId: string, path: string, content = ''): Promise<Result<void, unknown>> {
        return this.executeSessionOp(sessionId, () => this.userVfsTurnRepo.createFile(sessionId, path, content));
    }

    /** 会话 scope：新建目录经 userVfsTurnRepo（core 合一 mkdir）。 */
    // nm-style: keep-public — vfs-file.manager.test.ts 直接 import 断言（去尾斜杠口径）；file-manager 集成测试 mock，测试锁名
    sessionCreateDirectory(sessionId: string, dirPath: string): Promise<Result<void, unknown>> {
        const normalized = dirPath.endsWith('/') ? dirPath.slice(0, -1) : dirPath;
        return this.executeSessionOp(sessionId, () => this.userVfsTurnRepo.mkdir(sessionId, normalized));
    }

    /** 会话 scope：重命名文件经 userVfsTurnRepo（core 合一 rename）。 */
    // nm-style: keep-public — vfs-file.manager.test.ts 直接 import 断言；file-manager 集成测试 mock，测试锁名
    sessionRenameFile(p: SessionRenameFileParams): Promise<Result<void, unknown>> {
        const {sessionId, oldPath, newPath, options} = p;
        return this.executeSessionOp(sessionId, () => this.userVfsTurnRepo.rename(sessionId, oldPath, newPath), options);
    }

    /** 会话 scope：保存文件经 userVfsTurnRepo（含锚点 diff；core 合一 save，no-op 返回 null）。基线读取经仓储现建单树 VFS。 */
    // nm-style: keep-public — vfs-file.manager.test.ts / file-editor-screen.test.tsx 直接 import 与断言，测试锁名
    async sessionSaveFile(p: SessionSaveFileParams): Promise<Result<void, unknown>> {
        const {sessionId, path, content} = p;
        const baselineResult = await this.userVfsTurnRepo.readUserVfsSaveBaseline(path);
        if (!baselineResult.ok) return Result.err(baselineResult.error);
        const baseline = baselineResult.value;
        return this.executeSessionOp(sessionId, () => this.userVfsTurnRepo.save(sessionId, {baseline, path, fileContentAtSave: content}));
    }
}
