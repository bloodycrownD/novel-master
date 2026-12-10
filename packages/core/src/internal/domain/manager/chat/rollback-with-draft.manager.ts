/**
 * 回滚与批注草稿处理合并编排（R20 · 负责人裁决：草稿处理并进回滚本身，
 * 撤销发送的锚点消息在回滚事务内被物理删除、事后读不到附件，快照由核心在
 * 事务前自取，不引入两端的内存快照入参）。
 *
 * 方法体顺序固定：
 * a. 回滚事务之前，核心自己读出锚点消息的附件并留作快照（消息此时还在）；
 * b. 执行回滚事务，失败原样返回错误、草稿一律不动（保住现有失败语义）；
 * c. 成功后按 mode 处理草稿存储：rewind 清空该会话草稿；undo-send 不清空，
 *    把锚点附件里解析出的批注草稿加进去（复用 AttachmentXmlCodec 既有解析，
 *    净结果与两端现有净结果一致——两端 renderer / hook 的「保留未发送草稿 +
 *    反投影附件草稿并存」）。
 *
 * 两端的界面投影恢复（输入框正文恢复、状态条刷新）留两端（界面状态）。
 *
 * @module domain/manager/chat/rollback-with-draft
 */

import { chatAnnotateDraftStore } from "@/internal/domain/manager/chat/chat-annotate-draft-store.manager.js";
import { AttachmentXmlCodec } from "@/internal/domain/component/chat/attachment/attachment-xml-codec.js";
import type { RollbackOptions } from "@/internal/domain/manager/message-checkpoint/rollback-flow.manager.js";
import type { ChatMessageData } from "@/api/model/chat/message.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";

/** {@link RollbackWithDraftManager} 依赖（装配面注入）。 */
export interface RollbackWithDraftManagerDeps {
    /** 回滚事务通道（rollbackToMessage 就地窄切片，结构满足 session-fs 域 MessageRollbackService 即可注入）。 */
    readonly rollback: {
        rollbackToMessage(sessionId: string, projectId: string, messageId: string, options?: RollbackOptions): Promise<Result<void, AppError>>;
    };
    /** 锚点消息读口（事务前快照用；按 id 单行读）。 */
    readonly messages: {
        findById(id: string): Promise<ChatMessageData | null>;
    };
}

/** R20 回滚入参：mode 为锚点角色输入（rewind=回退到助手消息；undo-send=撤销发送）。 */
export interface RollbackWithDraftParams {
    readonly sessionId: string;
    readonly projectId: string;
    readonly messageId: string;
    readonly mode: "rewind" | "undo-send";
    readonly options?: RollbackOptions;
}

/** 回滚 + 批注草稿处理合并管理器（编排体；草稿存储为进程级 store 单例）。 */
export class RollbackWithDraftManager {
    constructor(private readonly deps: RollbackWithDraftManagerDeps) {}

    /**
   * 执行回滚并在成功后处理批注草稿存储；回滚失败时草稿一律不动。
   */
    async rollbackWithDraft(params: RollbackWithDraftParams): Promise<Result<void, AppError>> {
        // a. 事务前自取锚点附件快照（undo_send 锚点在事务内被截断删除，事后读不到）。
        const anchor = params.mode === "undo-send" ? await this.deps.messages.findById(params.messageId) : null;
        const anchorAttachments = anchor?.attachments ?? null;
        // b. 回滚事务：失败原样返回错误，草稿一律不动。
        const rolled = await this.deps.rollback.rollbackToMessage(params.sessionId, params.projectId, params.messageId, params.options);
        if (!rolled.ok) return rolled;
        // c. 成功后按锚点角色处理草稿存储（净结果 = 两端现状：保留未发送草稿 +
        //    反投影附件草稿并存 / rewind 清空）。
        if (params.mode === "rewind") {
            chatAnnotateDraftStore.clear(params.sessionId);
        } else if (anchorAttachments != null && anchorAttachments.length > 0) {
            for (const draft of AttachmentXmlCodec.decodeAnnotateDrafts(anchorAttachments)) {
                chatAnnotateDraftStore.add(params.sessionId, draft);
            }
        }
        return Result.ok(undefined);
    }
}
