/**
 * {@link DefaultMessageTranscriptEffectsService} 门面：编排体在
 * `internal/domain/manager/message/message-transcript-effects.manager`，逐方法转调。
 *
 * @module service/message/impl/message-transcript-effects.service
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import type { SetMessageFloorResult } from "@/internal/domain/manager/message/message-floor-compensation.manager.js";
import type { Result } from "@/api/common/errors/result.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { MessageTranscriptEffectsService } from "../port/message-transcript-effects.port.js";

/**
 * 消息 hide / show / tail 截断的统一副作用实现（门面）。
 */
export class DefaultMessageTranscriptEffectsService implements MessageTranscriptEffectsService {
    private get manager() { return CoreContainer.get("messageTranscriptEffectsManager"); }

    /** nm-style: keep-public — MessageTranscriptEffectsService 端口方法，desktop IPC handler 经 runtime 调用；内联会拆掉端口契约。 */
    async truncateMessagesAfter(sessionId: string, afterSeq: number): Promise<void> {
        return this.manager.truncateMessagesAfter(sessionId, afterSeq);
    }

    /** nm-style: keep-public — MessageTranscriptEffectsService 端口方法；hide/show 补偿编排权威在 MessageTranscriptEffectsManager。 */
    async setMessageFloorAtMessage(_projectId: string, sessionId: string, messageId: string): Promise<Result<SetMessageFloorResult, AppError>> {
        return this.manager.setMessageFloorAtMessage(_projectId, sessionId, messageId);
    }
}
