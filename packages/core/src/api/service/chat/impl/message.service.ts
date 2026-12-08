/**
 * Default message service（门面）：应用侧唯一入口，方法体只剩对
 * manager/chat/message.manager 的转调（core-api-internal 阶段二裁定五）。
 *
 * 实现整体沉没在 `internal/domain/manager/chat/message.manager`；管理器独有、
 * 不进本门面的四个方法（listMessageHeadersBySession / listBySessionFromSeq /
 * listBySessionTailOfRole / truncateAfter）由内部消费方（run-compaction、
 * chat-agent-session、subagent-tool）直接注入管理器。
 *
 * @module service/chat/impl/message.service
 */

import type { ChatMessageData } from "@/api/model/chat/message.js";
import type { MessageContent } from "@/api/model/chat/content-block.js";
import type { ChatSession } from "@/api/model/chat/session.js";
import type { LongTaskHooks } from "@/api/model/abort/abort-scope.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { DefaultMessageManager } from "@/internal/domain/manager/chat/message.manager.js";
import type { MessageManagerDeps } from "@/internal/domain/manager/chat/message.manager.js";
import type { MessageService } from "../port/message.port.js";

/**
 * Message service facade with monotonic `seq` and fork support.
 */
export class DefaultMessageService implements MessageService {
    private readonly manager: DefaultMessageManager;

    constructor(deps: MessageManagerDeps) {
        this.manager = new DefaultMessageManager(deps);
    }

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

    append(sessionId: string, role: string, content: MessageContent, options?: Parameters<MessageService["append"]>[3]): Promise<Result<ChatMessageData, AppError>> {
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
}
