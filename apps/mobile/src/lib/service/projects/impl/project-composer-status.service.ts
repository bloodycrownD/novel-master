/**
 * Composer 状态条投影服务实现：仅 annotate（user ops 拆除后收窄保留，D7）。
 *
 * 十七期第2轮签名审计（与 desktop 同款）：runtime 首参双端都未被引用
 * （`chatAnnotateDraftStore` 是 core 全局单例），已删除。投影真源在 core，
 * 本层只剩投递形态差异（mobile 落 storage，desktop 走 IPC 推送）。
 * 端口面见 `../port/project-composer-status.port.ts`。
 */
import {type MessageAttachment} from '@novel-master/core/model/chat';
import {ChatComposerDraft} from '@/lib/logic/chat/composer-draft';
import type {ProjectComposerStatusServiceDeps, ProjectComposerStatusService as ProjectComposerStatusPort} from '../port/project-composer-status.port';

/** Composer 状态条投影服务：session 真源 → 状态条 attachments（仅 annotate chip）。 */
export class ProjectComposerStatusService implements ProjectComposerStatusPort {
    constructor(private readonly deps: ProjectComposerStatusServiceDeps) {}

    /** session 真源 → 状态条 attachments（仅 annotate chip）。 */
    async forSession(sessionId: string): Promise<MessageAttachment[]> {
        return this.deps.annotateDraftRepo.chips(sessionId);
    }

    /**
   * Undo 中间态 / 手动重置常驻：直接清空状态条（Undo 可作中间态，随后反投影）。
   *
   * 正文 + `@` attach 由 replace 保留；本方法只清 UI 上条。
   */
    async refreshAfterSessionKkvCleared(scope: {readonly projectId: string; readonly sessionId: string}): Promise<void> {
        ChatComposerDraft.applyComposerStatusAttachmentsReplace({
            sessionId: scope.sessionId,
            attachments: [],
            annotateDraft: this.deps.annotateDraftRepo,
        });
    }

    /**
   * 置位 / 压缩成功：project(annotate)（`apply` 内 ∪ annotate）；禁止终态强制 `[]`。
   * annotate store 保留。
   */
    async refreshAfterFloorOrCompaction(scope: {readonly projectId: string; readonly sessionId: string}): Promise<void> {
        const attachments = await this.forSession(scope.sessionId);
        ChatComposerDraft.applyComposerStatusAttachmentsReplace({
            sessionId: scope.sessionId,
            attachments,
            annotateDraft: this.deps.annotateDraftRepo,
        });
    }
}
