/**
 * 批注草稿服务的手机端端口：core ComposerDraftService 的同参薄委托接口。
 * 界面与 hooks 只调这里的方法，不直接取核心行（mobile-boundary §3.4 #2）。
 * 全部异步返回 Result；subscribe 保持同步。实现住 `../impl/annotate-draft.service.ts`。
 */
import type {AppError, Result} from '@novel-master/core/common';
import type {AnnotateDraft} from '@novel-master/core/model/chat';
import type {MessageAttachment} from '@novel-master/core/model/message';
import type {AnnotateDraftPatch} from '@/lib/repository/annotate-draft/port/annotate-draft.port';

export interface AnnotateDraftService {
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
