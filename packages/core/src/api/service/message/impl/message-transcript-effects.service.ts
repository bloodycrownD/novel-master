/**
 * {@link DefaultMessageTranscriptEffectsService} 门面：压缩到指定消息的编排在
 * `CompactionOps.compactAtMessage`，本类只做跨层薄转调。
 *
 * @module service/message/impl/message-transcript-effects.service
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import type { Result } from "@/api/common/errors/result.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { MessageTranscriptEffectsService } from "../port/message-transcript-effects.port.js";

/**
 * 消息 hide / show 的统一副作用实现（门面）。
 */
export class DefaultMessageTranscriptEffectsService implements MessageTranscriptEffectsService {
    private get compactionOps() { return CoreContainer.get("compactionOps"); }

    /** nm-style: keep-public — MessageTranscriptEffectsService 端口方法；编排本体在 CompactionOps.compactAtMessage。 */
    async compactAtMessage(sessionId: string, messageId: string): Promise<Result<number, AppError>> {
        return this.compactionOps.compactAtMessage(sessionId, messageId);
    }
}
