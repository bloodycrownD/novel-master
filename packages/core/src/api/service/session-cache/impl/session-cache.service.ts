/**
 * 会话缓存服务：直接转调 SessionPromptCaches 的两个清缓存入口，自己不做编排、不持有状态。
 *
 * @module api/service/session-cache/impl/session-cache.service
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { SessionPromptCaches } from "@/internal/domain/manager/chat/clear-session-prompt-caches.manager.js";
import type { SessionCacheService } from "../port/session-cache.port.js";

export class DefaultSessionCacheService implements SessionCacheService {
    async clearPromptCaches(sessionId: string): Promise<Result<void, AppError>> {
        await SessionPromptCaches.clear(sessionId);
        return Result.ok(undefined);
    }

    clearFileCache(sessionId: string): Promise<Result<void, AppError>> {
        return SessionPromptCaches.clearFileCache(sessionId);
    }
}
