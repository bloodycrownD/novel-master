/**
 * 消息 transcript 副作用契约：压缩到指定消息（hide 前缀 + show 后缀）。编排本体在
 * `CompactionOps.compactAtMessage`，本端口只声明跨层契约。
 *
 * @module api/service/message/port/message-transcript-effects.port
 */
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";

/** 消息隐藏状态的统一副作用服务。 */
export interface MessageTranscriptEffectsService {
    /** hide 前缀 + show 后缀，返回改动的行数；不 truncate；不 capture worktree 块。 */
    compactAtMessage(sessionId: string, messageId: string): Promise<Result<number, AppError>>;
}
