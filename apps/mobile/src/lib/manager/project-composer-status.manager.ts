/**
 * Composer 状态条投影管理器（登记行 projectComposerStatusManager，行体 = new
 * 本类）：批注并入整份输入框草稿持久化后，投影只剩 annotate chip 一路，逐方法
 * 转调 annotateDraftRepository 仓储行的 chips（核心 ComposerDraftService 投影）。
 * 依赖经取值属性现取，构造期不攥任何实例。
 *
 * @module lib/manager/project-composer-status.manager
 */
import type {AppError, Result} from '@novel-master/core/common';
import type {MessageAttachment} from '@novel-master/core/model/message';
import {Container} from '@/lib/container';

export class ProjectComposerStatusManager {
    // 批注草稿仓储（登记行 annotateDraftRepository，核心触点通道）：取值属性，调用时才查登记表。
    private get annotateDraftRepository() {
        return Container.get('annotateDraftRepository');
    }

    /** session 真源 → 状态条 attachments（仅 annotate chip）。 */
    async forSession(sessionId: string): Promise<Result<MessageAttachment[], AppError>> {
        return this.annotateDraftRepository.chips(sessionId);
    }
}
