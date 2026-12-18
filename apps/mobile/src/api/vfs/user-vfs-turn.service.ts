/**
 * 会话通道在手机端的服务：直接实现核心包的会话通道端口并薄转发，外加手机端才做的
 * Composer 状态条投影刷新（仅 annotate，无净 diff）。
 *
 * @module api/vfs/user-vfs-turn.service
 */
import {type AppError, type Result} from '@novel-master/core/common';
import {CoreServices, type CoreRows} from '@novel-master/core/registry';
import type {UserVfsSaveParams} from '@novel-master/core/model/vfs';
import type {UserVfsTurnExecuteResult, UserVfsTurnOp, UserVfsTurnService as CoreUserVfsTurnPort} from '@novel-master/core/service/chat';
import {Container} from '@/lib/container';
import {ChatComposerDraft} from '@/lib/logic/chat/composer-draft';

export class UserVfsTurnService implements CoreUserVfsTurnPort {
    private get UserVfsTurnCoreService(): CoreRows['userVfsTurnService'] {
        return CoreServices.get('userVfsTurnService');
    }

    executeOp(sessionId: string, op: UserVfsTurnOp): Promise<UserVfsTurnExecuteResult> {
        return this.UserVfsTurnCoreService.executeOp(sessionId, op);
    }

    createFile(sessionId: string, path: string, content?: string): Promise<UserVfsTurnExecuteResult> {
        return this.UserVfsTurnCoreService.createFile(sessionId, path, content);
    }

    mkdir(sessionId: string, path: string): Promise<UserVfsTurnExecuteResult> {
        return this.UserVfsTurnCoreService.mkdir(sessionId, path);
    }

    rename(sessionId: string, from: string, to: string): Promise<UserVfsTurnExecuteResult> {
        return this.UserVfsTurnCoreService.rename(sessionId, from, to);
    }

    moveBatch(sessionId: string, paths: readonly string[], targetDir: string): Promise<UserVfsTurnExecuteResult> {
        return this.UserVfsTurnCoreService.moveBatch(sessionId, paths, targetDir);
    }

    save(sessionId: string, p: UserVfsSaveParams): Promise<UserVfsTurnExecuteResult | null> {
        return this.UserVfsTurnCoreService.save(sessionId, p);
    }

    delete(sessionId: string, path: string, recursive?: boolean): Promise<UserVfsTurnExecuteResult> {
        return this.UserVfsTurnCoreService.delete(sessionId, path, recursive);
    }

    resetSessionCache(params: {sessionId: string}): Promise<Result<void, AppError>> {
        return this.UserVfsTurnCoreService.resetSessionCache(params);
    }

    clearPromptCaches(sessionId: string): Promise<Result<void, AppError>> {
        return this.UserVfsTurnCoreService.clearPromptCaches(sessionId);
    }

    refreshUnifiedToolTurnFlag(): Promise<Result<void, AppError>> {
        return this.UserVfsTurnCoreService.refreshUnifiedToolTurnFlag();
    }

    isUnifiedToolTurnEnabled(): boolean {
        return this.UserVfsTurnCoreService.isUnifiedToolTurnEnabled();
    }

    /** 批次结束后补一次状态条投影（仅 annotate，无净 diff）。 */
    async refreshComposerStatus(sessionId: string): Promise<void> {
        const attachments = await Container.get('projectComposerStatusManager').forSession(sessionId);
        const annotateDraft = Container.get('annotateDraftRepository');
        ChatComposerDraft.applyComposerStatusAttachmentsReplace({sessionId, attachments, annotateDraft});
    }
}
