/**
 * Default message runtime service（§5.2 切片门面）：run 时段消息读口的门面服务
 * ——方法面 = MessageRuntimeService 切片端口全量（MessageService 端口面 ∪
 * 压缩执行的两个管理器独有读法 ∪ task 工具的末条按角色读法 ∪ truncateAfter），
 * 逐成员一行转调持有的管理器实例。
 *
 * @module service/chat/impl/message-runtime.service
 */

import type { ChatMessageData, ChatMessageHeader } from "@/api/model/chat/message.js";
import type { MessageContent } from "@/api/model/chat/content-block.js";
import type { ChatSession } from "@/api/model/chat/session.js";
import type { LongTaskHooks } from "@/api/model/abort/abort-scope.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import { DefaultMessageManager } from "@/internal/domain/manager/chat/message.manager.js";
import type { MessageRuntimeService } from "../port/runtime-slice.port.js";

/**
 * run 时段消息读口门面：MessageService 端口面 ∪ 管理器独有读法。
 */
export class DefaultMessageRuntimeService implements MessageRuntimeService {
    private readonly manager: DefaultMessageManager = new DefaultMessageManager();

    listBySession(sessionId: string, options?: { includeHidden?: boolean }, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>> {
        return this.manager.listBySession(sessionId, options, hooks);
    }

    listBySessionTail(sessionId: string, options: { limit: number }, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>> {
        return this.manager.listBySessionTail(sessionId, options, hooks);
    }

    listBySessionPage(sessionId: string, options: { limit: number; beforeSeq?: number }, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>> {
        return this.manager.listBySessionPage(sessionId, options, hooks);
    }

    get(id: string): Promise<Result<ChatMessageData, AppError>> {
        return this.manager.get(id);
    }

    append(sessionId: string, role: string, content: MessageContent, options?: Parameters<MessageRuntimeService["append"]>[3]): Promise<Result<ChatMessageData, AppError>> {
        return this.manager.append(sessionId, role, content, options);
    }

    delete(id: string): Promise<Result<void, AppError>> {
        return this.manager.delete(id);
    }

    updateContent(messageId: string, content: MessageContent): Promise<Result<ChatMessageData, AppError>> {
        return this.manager.updateContent(messageId, content);
    }

    fork(sessionId: string, upToMessageId: string, hooks?: LongTaskHooks): Promise<Outcome<ChatSession>> {
        return this.manager.fork(sessionId, upToMessageId, hooks);
    }

    hideRange(sessionId: string, fromSeq: number, toSeq: number): Promise<Result<number, AppError>> {
        return this.manager.hideRange(sessionId, fromSeq, toSeq);
    }

    showRange(sessionId: string, fromSeq: number, toSeq: number): Promise<Result<number, AppError>> {
        return this.manager.showRange(sessionId, fromSeq, toSeq);
    }

    /** 压缩执行读全会话消息头。 */
    listMessageHeadersBySession(sessionId: string): Promise<ChatMessageHeader[]> {
        return this.manager.listMessageHeadersBySession(sessionId);
    }

    /** 压缩执行按序读消息（片间让步经 hooks 透传）。 */
    listBySessionFromSeq(sessionId: string, fromSeq: number, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>> {
        return this.manager.listBySessionFromSeq(sessionId, fromSeq, hooks);
    }

    /** run 时段 task 工具读子会话末条指定角色消息（收尾摘要取 assistant）。 */
    listBySessionTailOfRole(sessionId: string, options: { role: string; limit: number }, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>> {
        return this.manager.listBySessionTailOfRole(sessionId, options, hooks);
    }

    /** run 时段截断指定消息之后的历史（隐藏而非删除，range 失效保留）。 */
    truncateAfter(sessionId: string, afterMessageId: string | null): Promise<Result<void, AppError>> {
        return this.manager.truncateAfter(sessionId, afterMessageId);
    }
}
