/**
 * token 用量读口服务端口：会话读数单口。计数编排、缓存与失效随分词器退役，
 * 读数统一走 {@link PromptUsageManager.estimateSession}（SessionUsageManager
 * 的一份计算）。数据契约走 `@novel-master/core/model/tokenizer`。
 *
 * @module api/service/tokenizer/port/prompt-usage
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import type { SessionTokenStats } from "@/api/model/tokenizer/session-token-stats.js";

/** token 用量读口服务（apps 的 chat-prompt-tokens 消费）。 */
export interface PromptUsageService {
    /** 会话 token 读口（`PromptUsageManager.estimateSession` 转调）：在途请求，按停后正在跑的拼装停下、结果落 `Cancelled`（不交读数）。 */
    estimateSession(sessionId: string): InFlightRequest<Result<SessionTokenStats, AppError>>;
}
