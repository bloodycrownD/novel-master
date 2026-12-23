/**
 * Default message runtime service（§5.2 切片门面）：run 时段消息读口的门面服务
 * ——方法面 = MessageRuntimeService 端口全量，逐成员一行转调持有的管理器实例。
 *
 * @module service/message/impl/message-runtime.service
 */

import type { ChatMessageData } from "@/api/model/message/message.js";
import type { MessageContent } from "@/api/model/message/content-block.js";
import type { Session } from "@/api/model/session/session.js";
import type { LongTaskHooks } from "@/api/common/cancel/abort-scope.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { MessageRuntimeService } from "../../chat/port/runtime-slice.port.js";

/** run 时段消息读口门面：逐方法转调 messageManager。 */
export class DefaultMessageRuntimeService implements MessageRuntimeService {
    private get manager() { return CoreContainer.get("messageManager"); }

    queryByParams(params: Parameters<MessageRuntimeService["queryByParams"]>[0], hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>> {
        return this.manager.queryByParams(params, hooks);
    }

    queryById(id: string): Promise<Result<ChatMessageData | null, AppError>> {
        return this.manager.queryById(id);
    }

    append(sessionId: string, role: string, content: MessageContent, options?: Parameters<MessageRuntimeService["append"]>[3]): Promise<Result<ChatMessageData, AppError>> {
        return this.manager.append(sessionId, role, content, options);
    }

    begin(sessionId: string, role: string, content: MessageContent, options?: Parameters<MessageRuntimeService["begin"]>[3]): Promise<Result<ChatMessageData, AppError>> {
        return this.manager.begin(sessionId, role, content, options);
    }

    complete(messageId: string, changes: Parameters<MessageRuntimeService["complete"]>[1]): Promise<Result<boolean, AppError>> {
        return this.manager.complete(messageId, changes);
    }

    updateByParams(id: string, changes: Parameters<MessageRuntimeService["updateByParams"]>[1]): Promise<Result<boolean, AppError>> {
        return this.manager.updateByParams(id, changes);
    }

    delete(id: string): Promise<Result<void, AppError>> {
        return this.manager.delete(id);
    }

    updateContent(messageId: string, content: MessageContent): Promise<Result<ChatMessageData, AppError>> {
        return this.manager.updateContent(messageId, content);
    }

    fork(sessionId: string, upToMessageId: string, hooks?: LongTaskHooks): Promise<Outcome<Session>> {
        return this.manager.fork(sessionId, upToMessageId, hooks);
    }

    updateHiddenRange(sessionId: string, fromSeq: number, toSeq: number, hidden: boolean): Promise<Result<number, AppError>> {
        return this.manager.updateHiddenRange(sessionId, fromSeq, toSeq, hidden);
    }

    truncateAfter(sessionId: string, afterMessageId: string | null): Promise<Result<void, AppError>> {
        return this.manager.truncateAfter(sessionId, afterMessageId);
    }
}
