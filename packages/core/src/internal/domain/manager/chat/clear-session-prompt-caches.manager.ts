/**
 * session scope 缓存清场：导入/模板拉取后的 `file_cache` 域对齐。
 *
 * @module domain/manager/chat/clear-session-prompt-caches
 */

import { SESSION_KKV_DOMAIN_FILE_CACHE } from "@/api/model/session-kkv/session-kkv-domains.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { Result } from "@/api/common/errors/result.js";
import type { AppError } from "@/api/common/errors/app-error.js";

const log = LogFactory.create("vfs.clear-session-prompt-caches");

/** session 导入/模板拉取后的提示词缓存对齐（清 file_cache 域）。 */
export const SessionPromptCaches = {
    /**
   * 清空该 session 的 `file_cache` 域（best-effort）。
   *
   * 清空的时机与置位 / 压缩（run-compaction / message-floor-compensation）一致，
   * 但错误口径与置位**有意不同**：这里整体 try/catch 吞错 + warn——调用时机是
   * 导入/模板拉取事务成功提交之后，文件已落库，缓存对齐失败只影响下一次提示词
   * 重评估，不应让导入报错；**置位**清空失败意味着会话状态错乱，裸 await 上抛是
   * 刻意的（压缩侧同样吞错 warn——见 run-compaction 头注释，压缩侧的清域也是
   * best-effort）。
   */
    async clear(sessionId: string): Promise<void> {
        // 对象装配拍板②：会话 KKV 是登记表内部行，方法签名里的依赖参数改类内经
        // CoreContainer 取值（无状态 helper 对象，取值收在方法体内）。
        const sessionKkv = CoreContainer.get("sessionKkv");
        try {
            const fileCleared = await sessionKkv.clearDomain(sessionId, SESSION_KKV_DOMAIN_FILE_CACHE);
            if (!fileCleared.ok) {
                log.warn(`best-effort 清空提示词缓存失败（session=${sessionId}）`, { error: fileCleared.error });
            }
        } catch (error) {
            log.warn(`best-effort 清空提示词缓存失败（session=${sessionId}）`, { error });
        }
    },

    /** 只清该 session 的 `file_cache` 域，失败沿 Result 交还。 */
    async clearFileCache(sessionId: string): Promise<Result<void, AppError>> {
        const sessionKkv = CoreContainer.get("sessionKkv");
        const cleared = await sessionKkv.clearDomain(sessionId, SESSION_KKV_DOMAIN_FILE_CACHE);
        if (!cleared.ok) {
            return Result.err(cleared.error);
        }
        return Result.ok(undefined);
    },
} as const;
