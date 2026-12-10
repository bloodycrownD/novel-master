/**
 * {@link DefaultMessageTranscriptEffectsService} 门面：编排体在
 * `internal/domain/manager/chat/message-transcript-effects.manager`，逐方法转调。
 *
 * @module service/chat/impl/message-transcript-effects.service
 */

import { MessageTranscriptEffectsManager } from "@/internal/domain/manager/chat/message-transcript-effects.manager.js";
import type { MessageTranscriptEffectsManagerDeps } from "@/internal/domain/manager/chat/message-transcript-effects.manager.js";
import type { SetMessageFloorResult } from "@/internal/domain/manager/chat/message-floor-compensation.manager.js";
import type { Result } from "@/api/common/errors/either.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { MessageTranscriptEffectsService } from "../port/message-transcript-effects.port.js";

/**
 * 消息 hide / show / tail 截断的统一副作用实现（门面）。
 */
export class DefaultMessageTranscriptEffectsService implements MessageTranscriptEffectsService {
    private readonly manager: MessageTranscriptEffectsManager;

    constructor(deps: MessageTranscriptEffectsManagerDeps) {
        this.manager = new MessageTranscriptEffectsManager(deps);
    }

    /** nm-style: keep-public — MessageTranscriptEffectsService 端口方法，desktop IPC handler 经 runtime 调用；内联会拆掉端口契约。 */
    async truncateMessagesAfter(sessionId: string, afterSeq: number): Promise<void> {
        return this.manager.truncateMessagesAfter(sessionId, afterSeq);
    }

    /** nm-style: keep-public — MessageTranscriptEffectsService 端口方法；hide/show 补偿编排权威在 MessageTranscriptEffectsManager。 */
    async setMessageFloorAtMessage(_projectId: string, sessionId: string, messageId: string): Promise<Result<SetMessageFloorResult, AppError>> {
        return this.manager.setMessageFloorAtMessage(_projectId, sessionId, messageId);
    }
}
