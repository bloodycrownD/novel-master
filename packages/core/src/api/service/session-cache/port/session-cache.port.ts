/**
 * 会话缓存服务端口。
 *
 * @module api/service/session-cache/port/session-cache.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";

/** 会话缓存服务：清会话文件缓存与提示词缓存。 */
export interface SessionCacheService {
    /** 清会话文件缓存、接口提示词占用记录、工具调用次数缓存（整体尽力而为，失败只记日志，恒返回成功）。 */
    clearPromptCaches(sessionId: string): Promise<Result<void, AppError>>;
    /** 只清会话文件缓存；失败沿 Result 交还。 */
    clearFileCache(sessionId: string): Promise<Result<void, AppError>>;
}
