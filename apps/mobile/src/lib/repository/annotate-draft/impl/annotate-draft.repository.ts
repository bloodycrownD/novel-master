/**
 * annotateDraftRepository 仓储实现：逐方法转调核心 ComposerDraftService（登记行
 * composerDraftService，批注与输入框草稿合并持久化后的唯一真源）。核心常驻行经
 * 取值属性现取，仓储不持状态；sessionId 空值读返回空、写静默 no-op。
 *
 * @module lib/repository/annotate-draft/impl/annotate-draft.repository
 */
import {Result} from '@novel-master/core/common';
import type {AppError} from '@novel-master/core/common';
import {CoreServices, type CoreRows} from '@novel-master/core/registry';
import type {AnnotateDraft} from '@novel-master/core/model/chat';
import type {MessageAttachment} from '@novel-master/core/model/message';
import type {AnnotateDraftPatch, AnnotateDraftRepositoryPort} from '../port/annotate-draft.port';

/** 空会话 id（null / ''）：读空、写 no-op，沿用旧包装口径。 */
function hasSession(sessionId: string | undefined): sessionId is string {
    return sessionId != null && sessionId !== '';
}

export class AnnotateDraftRepository implements AnnotateDraftRepositoryPort {
    /** core 输入框草稿服务（核心常驻行 composerDraftService）。 */
    private get composerDraftCoreService(): CoreRows['composerDraftService'] {
        return CoreServices.get('composerDraftService');
    }

    async list(sessionId: string | undefined): Promise<Result<readonly AnnotateDraft[], AppError>> {
        if (!hasSession(sessionId)) {
            return Result.ok([]);
        }
        const draft = await this.composerDraftCoreService.get(sessionId);
        return draft.ok ? Result.ok(draft.value.annotates) : Result.err(draft.error);
    }

    async has(sessionId: string | undefined): Promise<Result<boolean, AppError>> {
        if (!hasSession(sessionId)) {
            return Result.ok(false);
        }
        const draft = await this.composerDraftCoreService.get(sessionId);
        return draft.ok ? Result.ok(draft.value.annotates.length > 0) : Result.err(draft.error);
    }

    async chips(sessionId: string | undefined): Promise<Result<MessageAttachment[], AppError>> {
        if (!hasSession(sessionId)) {
            return Result.ok([]);
        }
        return this.composerDraftCoreService.annotateChips(sessionId);
    }

    async add(sessionId: string, draft: AnnotateDraft): Promise<Result<void, AppError>> {
        return this.composerDraftCoreService.addAnnotate(sessionId, draft);
    }

    async update(sessionId: string, id: string, patch: AnnotateDraftPatch): Promise<Result<void, AppError>> {
        return this.composerDraftCoreService.updateAnnotate(sessionId, id, patch);
    }

    async remove(sessionId: string, id: string): Promise<Result<void, AppError>> {
        return this.composerDraftCoreService.removeAnnotate(sessionId, id);
    }

    async clear(sessionId: string | undefined): Promise<Result<void, AppError>> {
        if (!hasSession(sessionId)) {
            return Result.ok(undefined);
        }
        return this.composerDraftCoreService.clear(sessionId);
    }

    subscribe(listener: (sessionId: string) => void): () => void {
        return this.composerDraftCoreService.subscribe(listener);
    }
}
