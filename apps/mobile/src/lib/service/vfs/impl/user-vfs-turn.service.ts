/**
 * 会话 scope 用户 VFS 操作服务实现：core userVfsTurn 会话操作的编排壳（新建/
 * 改名/保存，锚点 diff；写盘即时）。纯 VFS 部分在 vfs.repository。端口面见
 * `../port/user-vfs-turn.port.ts`。
 */
import {type UserVfsTurnExecuteResult} from '@novel-master/core/service/chat';
import {VfsParts} from '@novel-master/core/service/vfs';

import {Result} from '@novel-master/core/common';
import {ChatComposerDraft} from '@/lib/logic/chat/composer-draft';
import type {MobileNovelMasterRuntime} from '../../../manager/runtime.port';
import {ProjectComposerStatusService} from '@/lib/service/projects/impl/project-composer-status.service';
import type {ExecuteSessionUserVfsOpOptions, SessionRenameFileParams, SessionSaveFileParams, UserVfsTurnService} from '../port/user-vfs-turn.port';

export const UserVfsTurnManager: UserVfsTurnService = {
    /**
   * 经 userVfsTurn 执行 core 合一操作（build op + executeSessionOp 已在 core 内
   * 合一，`run` 闭包调 `runtime.userVfsTurn` 的会话操作方法）；失败沿 `Result.err`
   * 接力（错误通道迁移四期），调用方 UI 事件收口 formatError → toast。默认成功后
   * 轻量投影状态条。`run` 返回 `null`（save 的 no-op：内容无变化）时与原
   * buildSave 返回 null 的语义一致——直接成功返回，不刷新状态条。
   */
    async executeSessionOp(runtime, sessionId, run, options = {}): Promise<Result<void, unknown>> {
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
        await UserVfsTurnManager.refreshComposerStatus(sessionId);
        return Result.ok(undefined);
    },

    /** 批次结束后补一次状态条投影（仅 annotate，无净 diff）。 */
    async refreshComposerStatus(sessionId: string): Promise<void> {
        const attachments = await ProjectComposerStatusService.forSession(sessionId);
        ChatComposerDraft.applyComposerStatusAttachmentsReplace({sessionId, attachments});
    },

    /** 会话 scope：新建文件经 userVfsTurn（core 合一 createFile）。 */
    // nm-style: keep-public — vfs-file.manager.test.ts 直接 import 断言；file-manager 集成测试以模块接缝 mock，测试锁名
    async sessionCreateFile(runtime: MobileNovelMasterRuntime, sessionId: string, path: string, content = ''): Promise<Result<void, unknown>> {
        return UserVfsTurnManager.executeSessionOp(runtime, sessionId, () => runtime.userVfsTurn.createFile(sessionId, path, content));
    },

    /** 会话 scope：新建目录经 userVfsTurn（core 合一 mkdir）。 */
    // nm-style: keep-public — vfs-file.manager.test.ts 直接 import 断言（去尾斜杠口径）；file-manager 集成测试 mock，测试锁名
    async sessionCreateDirectory(runtime: MobileNovelMasterRuntime, sessionId: string, dirPath: string): Promise<Result<void, unknown>> {
        const normalized = dirPath.endsWith('/') ? dirPath.slice(0, -1) : dirPath;
        return UserVfsTurnManager.executeSessionOp(runtime, sessionId, () => runtime.userVfsTurn.mkdir(sessionId, normalized));
    },

    /** 会话 scope：重命名文件经 userVfsTurn（core 合一 rename）。 */
    // nm-style: keep-public — vfs-file.manager.test.ts 直接 import 断言；file-manager 集成测试 mock，测试锁名
    async sessionRenameFile(p: SessionRenameFileParams): Promise<Result<void, unknown>> {
        const {runtime, sessionId, oldPath, newPath, options} = p;
        return UserVfsTurnManager.executeSessionOp(runtime, sessionId, () => runtime.userVfsTurn.rename(sessionId, oldPath, newPath), options);
    },

    /** 会话 scope：保存文件经 userVfsTurn（含锚点 diff；core 合一 save，no-op 返回 null）。 */
    // nm-style: keep-public — vfs-file.manager.test.ts / file-editor-screen.test.tsx 直接 import 与断言，测试锁名
    async sessionSaveFile(p: SessionSaveFileParams): Promise<Result<void, unknown>> {
        const {runtime, sessionId, vfs, path, content, lastKnownContent} = p;
        const baselineResult = await VfsParts.readUserVfsSaveBaseline(vfs, path);
        if (!baselineResult.ok) return Result.err(baselineResult.error);
        const baseline = baselineResult.value;
        if (lastKnownContent != null && baseline != null && lastKnownContent !== baseline) {
            console.info('[user-vfs-turn] external_drift_detected', {path});
        }
        return UserVfsTurnManager.executeSessionOp(runtime, sessionId, () => runtime.userVfsTurn.save(sessionId, {baseline, path, fileContentAtSave: content}));
    },
};
