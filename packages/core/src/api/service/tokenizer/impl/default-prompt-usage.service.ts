/**
 * token 用量读口服务实现：逐方法转调 promptUsageManager 行实例（参数原样、
 * 返回原在途请求——端口协议边界，不是单行转手 wrapper）。
 *
 * @module api/service/tokenizer/impl/default-prompt-usage
 */

import type { SessionScope } from "@/api/model/session/session-scope.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import type { SessionTokenStats } from "@/api/model/tokenizer/session-token-stats.js";
import type { PromptUsageService as PromptUsageServicePort } from "../port/prompt-usage.port.js";

// nm-style: keep-public — PromptUsageService 端口实现（promptUsage 行体；原注释的工厂出口随对象装配退役）。
export class DefaultPromptUsageService implements PromptUsageServicePort {
    /** 会话 token 读口：逐方法转调 promptUsageManager 行实例。 */
    estimateSession(params: SessionScope): InFlightRequest<Result<SessionTokenStats, AppError>> {
        return CoreContainer.get("promptUsageManager").estimateSession(params);
    }
}
