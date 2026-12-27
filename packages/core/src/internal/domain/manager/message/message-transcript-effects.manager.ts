/**
 * 消息 hide / show 的统一副作用编排。
 *
 * @module domain/manager/message/message-transcript-effects
 */

import { Result } from "@/api/common/errors/result.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { SetMessageFloorResult } from "@/internal/domain/manager/message/message-floor-compensation.manager.js";

/** 消息 tail 截断 / 置位的统一副作用管理器。 */
export class MessageTranscriptEffectsManager extends BaseManager {
    protected readonly row = "messageTranscriptEffectsManager";

    private get messageFloorOps() { return this.container.get("messageFloorOps"); }

    /** hide 前缀 + show 后缀；不 truncate；不 capture worktree 块。 */
    async setMessageFloorAtMessage(sessionId: string, messageId: string): Promise<Result<SetMessageFloorResult, AppError>> {
        return this.messageFloorOps.apply({ sessionId, messageId });
    }
}
