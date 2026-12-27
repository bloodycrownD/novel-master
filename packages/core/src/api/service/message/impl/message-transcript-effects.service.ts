/**
 * {@link DefaultMessageTranscriptEffectsService} 门面：置位编排收进
 * `MessageManager.setMessageFloor`（hide/show 同一个事务 + 提交后清 file_cache），
 * 本类只做跨层薄转调。
 *
 * @module service/message/impl/message-transcript-effects.service
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import type { SetMessageFloorResult } from "@/api/model/message/message-floor.js";
import type { Result } from "@/api/common/errors/result.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { MessageTranscriptEffectsService } from "../port/message-transcript-effects.port.js";

/**
 * 消息 hide / show 的统一副作用实现（门面）。
 */
export class DefaultMessageTranscriptEffectsService implements MessageTranscriptEffectsService {
    private get messageManager() { return CoreContainer.get("messageManager"); }

    /** nm-style: keep-public — MessageTranscriptEffectsService 端口方法；置位编排权威在 MessageManager.setMessageFloor。 */
    async setMessageFloorAtMessage(sessionId: string, messageId: string): Promise<Result<SetMessageFloorResult, AppError>> {
        return this.messageManager.setMessageFloor(sessionId, messageId);
    }
}
