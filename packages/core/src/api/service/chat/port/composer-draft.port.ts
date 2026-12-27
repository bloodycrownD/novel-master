/**
 * Composer 草稿服务端口（`@novel-master/core/service/chat`）：输入框未发送状态
 * （正文/附件/确认区间/批注）的统一读写清、订阅与回滚重置。
 *
 * 全部异步、无内存副本：查询每次直读 session kkv；`subscribe` 只发会话维度、
 * 不带数据的变更信号，收到的人自己去读。实现是 `manager/chat/composer-draft.manager`
 * 行上的薄壳。
 *
 * @module api/service/chat/port/composer-draft.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { AnnotateDraft } from "@/api/model/chat/annotate-draft.schema.js";
import type { ComposerDraft, ComposerDraftSaveInput } from "@/api/model/chat/composer-draft.schema.js";
import type { MessageAttachment } from "@/api/model/message/message-attachment.schema.js";
import type { NovelMasterChatMessage } from "@/api/model/message/message.js";

export interface ComposerDraftService {
    /** 读整份草稿；缺行返回空草稿（text 空、attachments/annotates 空数组）。 */
    get(sessionId: string): Promise<Result<ComposerDraft, AppError>>;
    /** 保存正文/附件/确认区间（保留已有批注）；只存文本不发变更信号。 */
    save(sessionId: string, draft: ComposerDraftSaveInput): Promise<Result<void, AppError>>;
    /** 追加一条批注草稿；写成功广播。 */
    addAnnotate(sessionId: string, draft: AnnotateDraft): Promise<Result<void, AppError>>;
    /** 按 id 改批注的原文/说明；找不到 id 不写不广播。 */
    updateAnnotate(sessionId: string, id: string, patch: Pick<AnnotateDraft, "userAnnotation"> & Partial<Pick<AnnotateDraft, "originalText">>): Promise<Result<void, AppError>>;
    /** 按 id 删除批注；删空也写（等价清行）并广播。 */
    removeAnnotate(sessionId: string, id: string): Promise<Result<void, AppError>>;
    /** 按 path 投影 annotate 预览 chip（`source:user_ops` + `action:annotate`）。 */
    annotateChips(sessionId: string): Promise<Result<MessageAttachment[], AppError>>;
    /** 清空整份草稿并广播（发送成功、切换清空都走这里）。 */
    clear(sessionId: string): Promise<Result<void, AppError>>;
    /** 回滚后的草稿重置：撤销发送恢复批注、其余清空（见 ComposerDraftManager）。 */
    resetAfterRollback(sessionId: string, message: NovelMasterChatMessage): Promise<Result<void, AppError>>;
    /** 订阅草稿变更（sessionId 维度、不携带数据）；返回退订函数。 */
    subscribe(listener: (sessionId: string) => void): () => void;
}
