/**
 * 会话 scope 用户 VFS 操作服务实现：core userVfsTurn 会话操作的编排壳（新建/
 * 改名/保存，锚点 diff；写盘即时）。纯 VFS 部分在 vfs.repository。deps 由登记行
 * 注入（懒解析），方法体 deps.X 现取，不持 runtime。端口面见
 * `../port/user-vfs-turn.port.ts`。
 */
import {type UserVfsTurnExecuteResult} from '@novel-master/core/service/chat';
import {VfsParts} from '@novel-master/core/service/vfs';

import {Result} from '@novel-master/core/common';
import {ChatComposerDraft} from '@/lib/logic/chat/composer-draft';
import type {UserVfsTurnManagerDeps, ExecuteSessionUserVfsOpOptions, SessionRenameFileParams, SessionSaveFileParams, UserVfsTurnService} from '../port/user-vfs-turn.port';

// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
/** userVfsTurnManager 行的工厂：deps 由登记行注入（懒解析），service 不自己取 runtime。 */
export function createUserVfsTurnManager(deps: UserVfsTurnManagerDeps): UserVfsTurnService {
    /**
     * 经 userVfsTurn 执行 core 合一操作（build op + executeSessionOp 已在 core 内
     * 合一，`run` 闭包调 `deps.userVfsTurn` 的会话操作方法）；失败沿 `Result.err`
     * 接力（错误通道迁移四期），调用方 UI 事件收口 formatError → toast。默认成功后
     * 轻量投影状态条。`run` 返回 `null`（save 的 no-op：内容无变化）时与原
     * buildSave 返回 null 的语义一致——直接成功返回，不刷新状态条。
     */
    const executeSessionOp = async (sessionId: string, run: () => Promise<UserVfsTurnExecuteResult | null>, options: ExecuteSessionUserVfsOpOptions = {}): Promise<Result<void, unknown>> => {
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
        await manager.refreshComposerStatus(sessionId);
        return Result.ok(undefined);
    };

    /** 工厂体一次性私有装配：闭包互引的锚点（executeSessionOp 与四口方法的内部互调经它）。 */
    const manager: UserVfsTurnService = {
    /** 批次结束后补一次状态条投影（仅 annotate，无净 diff）。 */
    // nm-style: keep-public — 同批注草稿投影单点；内联会把 compose 状态条刷新散进各编排口
        async refreshComposerStatus(sessionId: string): Promise<void> {
            const attachments = await deps.projectComposerStatus.forSession(sessionId);
            ChatComposerDraft.applyComposerStatusAttachmentsReplace({sessionId, attachments});
        },

        /** 会话 scope：新建文件经 userVfsTurn（core 合一 createFile）。 */
        // nm-style: keep-public — vfs-file.manager.test.ts 直接 import 断言；file-manager 集成测试以模块接缝 mock，测试锁名
        sessionCreateFile(sessionId: string, path: string, content = ''): Promise<Result<void, unknown>> {
            return executeSessionOp(sessionId, () => deps.userVfsTurn.createFile(sessionId, path, content));
        },

        /** 会话 scope：新建目录经 userVfsTurn（core 合一 mkdir）。 */
        // nm-style: keep-public — vfs-file.manager.test.ts 直接 import 断言（去尾斜杠口径）；file-manager 集成测试 mock，测试锁名
        sessionCreateDirectory(sessionId: string, dirPath: string): Promise<Result<void, unknown>> {
            const normalized = dirPath.endsWith('/') ? dirPath.slice(0, -1) : dirPath;
            return executeSessionOp(sessionId, () => deps.userVfsTurn.mkdir(sessionId, normalized));
        },

        /** 会话 scope：重命名文件经 userVfsTurn（core 合一 rename）。 */
        // nm-style: keep-public — vfs-file.manager.test.ts 直接 import 断言；file-manager 集成测试 mock，测试锁名
        sessionRenameFile(p: SessionRenameFileParams): Promise<Result<void, unknown>> {
            const {sessionId, oldPath, newPath, options} = p;
            return executeSessionOp(sessionId, () => deps.userVfsTurn.rename(sessionId, oldPath, newPath), options);
        },

        /** 会话 scope：保存文件经 userVfsTurn（含锚点 diff；core 合一 save，no-op 返回 null）。基线读取的单树 VFS 经 deps.vfs() 现建。 */
        // nm-style: keep-public — vfs-file.manager.test.ts / file-editor-screen.test.tsx 直接 import 与断言，测试锁名
        async sessionSaveFile(p: SessionSaveFileParams): Promise<Result<void, unknown>> {
            const {sessionId, path, content} = p;
            const baselineResult = await VfsParts.readUserVfsSaveBaseline(deps.vfs(), path);
            if (!baselineResult.ok) return Result.err(baselineResult.error);
            const baseline = baselineResult.value;
            return executeSessionOp(sessionId, () => deps.userVfsTurn.save(sessionId, {baseline, path, fileContentAtSave: content}));
        },

        executeSessionOp,
    };
    return manager;
}
