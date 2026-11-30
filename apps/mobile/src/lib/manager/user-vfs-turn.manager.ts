/**
 * 会话 scope 用户 VFS 操作：经 UserVfsTurnService 执行（写盘即时）与 userVfsTurn
 * 包装的会话域编排（新建/改名/保存，锚点 diff）。纯 VFS 部分在 vfs.repository。
 *
 * @module lib/manager/user-vfs-turn.manager
 */
import {type UserVfsTurnOp} from '@novel-master/core/chat';
import {UserVfsTurnOps, type VfsService} from '@novel-master/core/vfs';

import {Result} from '@novel-master/core/errors';
import {ChatComposerDraft} from '@/storage/chat-composer-draft';
import type {MobileNovelMasterRuntime} from '@/runtime/types';
import {ProjectComposerStatusService} from '@/services/project-composer-status.service';
import {VfsRepository} from '../repository/vfs.repository';

/** {@link UserVfsTurnManager.executeSessionOp} 选项。 */
export type ExecuteSessionUserVfsOpOptions = {
    /**
   * 批量移动等场景：跳过每次 op 后的状态条刷新，批次末统一
   * {@link UserVfsTurnManager.refreshComposerStatus}。
   * 投影已收窄为仅 annotate；本开关仅合并批次末 notify。
   */
    readonly skipComposerStatusRefresh?: boolean;
};

/** 会话 scope 保存的参数对象（>4 参签名收口）：依赖与语义参数同对象，字段名即文档。 */
type SessionSaveFileParams = {
    readonly runtime: MobileNovelMasterRuntime;
    readonly vfs: VfsService;
    readonly sessionId: string;
    readonly path: string;
    readonly content: string;
    /** 外部漂移检测基线：与 userVfsTurn 基线不一致时打 external_drift_detected 日志。 */
    readonly lastKnownContent?: string | null;
};

/** 会话 scope 重命名的参数对象。 */
type SessionRenameFileParams = {
    readonly runtime: MobileNovelMasterRuntime;
    readonly sessionId: string;
    readonly oldPath: string;
    readonly newPath: string;
    readonly options?: ExecuteSessionUserVfsOpOptions;
};

export namespace UserVfsTurnManager {
    /**
   * 经 userVfsTurn 执行；失败沿 `Result.err` 接力（错误通道迁移四期），调用方
   * UI 事件收口 formatError → toast。默认成功后轻量投影状态条。
   */
    export async function executeSessionOp(runtime: MobileNovelMasterRuntime, sessionId: string, op: UserVfsTurnOp, options: ExecuteSessionUserVfsOpOptions = {}): Promise<Result<void, unknown>> {
        const result = await runtime.userVfsTurn.executeOp(sessionId, op);
        if (!result.ok) {
            return Result.err(result.error);
        }
        if (options.skipComposerStatusRefresh) {
            return Result.ok(undefined);
        }
        await refreshComposerStatus(sessionId);
        return Result.ok(undefined);
    }

    /** 批次结束后补一次状态条投影（仅 annotate，无净 diff）。 */
    export async function refreshComposerStatus(sessionId: string): Promise<void> {
        const attachments = await ProjectComposerStatusService.forSession(sessionId);
        ChatComposerDraft.applyComposerStatusAttachmentsReplace({sessionId, attachments});
    }

    /** 会话 scope：新建文件经 userVfsTurn。 */
    // nm-style: keep-public — vfs-file.manager.test.ts 直接 import 断言；file-manager 集成测试以模块接缝 mock，测试锁名
    export async function sessionCreateFile(runtime: MobileNovelMasterRuntime, sessionId: string, path: string, content = ''): Promise<Result<void, unknown>> {
        return executeSessionOp(runtime, sessionId, UserVfsTurnOps.buildCreateFile(path, content));
    }

    /** 会话 scope：新建目录经 userVfsTurn。 */
    // nm-style: keep-public — vfs-file.manager.test.ts 直接 import 断言（去尾斜杠口径）；file-manager 集成测试 mock，测试锁名
    export async function sessionCreateDirectory(runtime: MobileNovelMasterRuntime, sessionId: string, dirPath: string): Promise<Result<void, unknown>> {
        const normalized = dirPath.endsWith('/') ? dirPath.slice(0, -1) : dirPath;
        return executeSessionOp(runtime, sessionId, UserVfsTurnOps.buildMkdir(normalized));
    }

    /** 会话 scope：重命名文件经 userVfsTurn。 */
    // nm-style: keep-public — vfs-file.manager.test.ts 直接 import 断言；file-manager 集成测试 mock，测试锁名
    export async function sessionRenameFile(p: SessionRenameFileParams): Promise<Result<void, unknown>> {
        const {runtime, sessionId, oldPath, newPath, options} = p;
        return executeSessionOp(runtime, sessionId, UserVfsTurnOps.buildRename(oldPath, newPath), options);
    }

    /** 会话 scope：保存文件经 userVfsTurn（含锚点 diff）。 */
    // nm-style: keep-public — vfs-file.manager.test.ts / file-editor-screen.test.tsx 直接 import 与断言，测试锁名
    export async function sessionSaveFile(p: SessionSaveFileParams): Promise<Result<void, unknown>> {
        const {runtime, sessionId, vfs, path, content, lastKnownContent} = p;
        const baselineResult = await VfsRepository.readSaveBaseline(vfs, path);
        if (!baselineResult.ok) return Result.err(baselineResult.error);
        const baseline = baselineResult.value;
        if (lastKnownContent != null && baseline != null && lastKnownContent !== baseline) {
            console.info('[user-vfs-turn] external_drift_detected', {path});
        }
        const op = UserVfsTurnOps.buildSave({baseline, path, fileContentAtSave: content});
        if (op == null) {
            return Result.ok(undefined);
        }
        return executeSessionOp(runtime, sessionId, op);
    }
}
