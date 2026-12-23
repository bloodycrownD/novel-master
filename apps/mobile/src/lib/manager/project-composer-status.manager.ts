/**
 * Composer 状态条投影管理器（登记行 projectComposerStatusManager，行体 = new
 * 本类）：逻辑逐字来自 lib/service/projects/impl/project-composer-status.service.ts
 * 的 ProjectComposerStatusService（同层依赖整改②：该服务被 vfs/scope 域服务取用
 * 且自身有投影编排逻辑，逻辑本体搬进管理器；原 projectComposerStatus 服务行保留
 * 并改成逐方法转调本类）。依赖经取值属性现取（登记行 annotateDraftRepository），构造期
 * 不攥任何实例。
 *
 * Composer 状态条投影：仅 annotate（user ops 拆除后收窄保留，D7）。投影真源在
 * core，本层只剩投递形态差异（mobile 落 storage，desktop 走 IPC 推送）。
 *
 * @module lib/manager/project-composer-status.manager
 */
import { type MessageAttachment } from '@novel-master/core/model/message';
import {Container} from '@/lib/container';
import {ChatComposerDraft} from '@/lib/logic/chat/composer-draft';

export class ProjectComposerStatusManager {
    // core 批注草稿单例的仓储通道（登记行 annotateDraftRepository）：取值属性，调用时才查登记表。
    private get annotateDraftRepository() {
        return Container.get('annotateDraftRepository');
    }

    /** session 真源 → 状态条 attachments（仅 annotate chip）。 */
    async forSession(sessionId: string): Promise<MessageAttachment[]> {
        return this.annotateDraftRepository.chips(sessionId);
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
            annotateDraft: this.annotateDraftRepository,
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
            annotateDraft: this.annotateDraftRepository,
        });
    }
}
