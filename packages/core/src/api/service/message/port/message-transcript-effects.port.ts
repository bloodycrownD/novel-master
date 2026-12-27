/**
 * 消息 transcript 副作用契约：置位（hide 前缀 + show 后缀）。
 *
 * @module api/service/message/port/message-transcript-effects.port
 */
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { SetMessageFloorResult } from "@/internal/domain/manager/message/message-floor-compensation.manager.js";

/** 消息置位结果类型经本端口转出，消费方从端口引用即可。 */
export type { SetMessageFloorResult } from "@/internal/domain/manager/message/message-floor-compensation.manager.js";

/** 消息置位的统一副作用服务。 */
export interface MessageTranscriptEffectsService {
    /** hide 前缀 + show 后缀；不 truncate；不 capture worktree 块。 */
    setMessageFloorAtMessage(
        sessionId: string,
        messageId: string
    ): Promise<Result<SetMessageFloorResult, AppError>>;
}
