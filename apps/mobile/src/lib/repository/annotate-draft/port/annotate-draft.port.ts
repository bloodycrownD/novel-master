/**
 * annotateDraft 仓储契约：批注草稿读写清的统一出口。全部异步转调核心
 * ComposerDraftService（批注已并入整份输入框草稿持久化），返回 Result；
 * subscribe 保持同步透传。sessionId 空值（null / ''）读返回空、写静默
 * no-op（沿用旧包装口径，调用点免判空）。
 *
 * @module lib/repository/annotate-draft/port/annotate-draft.port
 */
import type {AppError, Result} from '@novel-master/core/common';
import type {AnnotateDraft} from '@novel-master/core/model/chat';
import type {MessageAttachment} from '@novel-master/core/model/message';

/** update 的写侧入参：按 id 改说明，原文可选。 */
export type AnnotateDraftPatch = Pick<AnnotateDraft, 'userAnnotation'> & Partial<Pick<AnnotateDraft, 'originalText'>>;

export interface AnnotateDraftRepositoryPort {
    /** 读本会话未发送批注草稿（快照，每次直读库）。 */
    list(sessionId: string | undefined): Promise<Result<readonly AnnotateDraft[], AppError>>;
    /** 本会话是否有未发送批注。 */
    has(sessionId: string | undefined): Promise<Result<boolean, AppError>>;
    /** 按 path 投影 annotate 预览 chip（`source:user_ops` + `action:annotate`）。 */
    chips(sessionId: string | undefined): Promise<Result<MessageAttachment[], AppError>>;
    /** 新增一条批注草稿。 */
    add(sessionId: string, draft: AnnotateDraft): Promise<Result<void, AppError>>;
    /** 更新一条批注说明（按 id）。 */
    update(sessionId: string, id: string, patch: AnnotateDraftPatch): Promise<Result<void, AppError>>;
    /** 删除一条批注草稿（按 id）。 */
    remove(sessionId: string, id: string): Promise<Result<void, AppError>>;
    /** 清空本会话批注（整份草稿一起清）。 */
    clear(sessionId: string | undefined): Promise<Result<void, AppError>>;
    /** 订阅草稿变更（回调收发生变化的会话 id），返回退订函数。 */
    subscribe(listener: (sessionId: string) => void): () => void;
}
