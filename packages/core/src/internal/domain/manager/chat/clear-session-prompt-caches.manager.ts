/**
 * session scope 缓存清场：导入/模板拉取后的 `file_cache` 域对齐。
 *
 * @module domain/manager/chat/clear-session-prompt-caches
 */

import { LogFactory } from "@/api/common/log/log-factory.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { Result } from "@/api/common/errors/result.js";
import type { AppError } from "@/api/common/errors/app-error.js";

const log = LogFactory.create("vfs.clear-session-prompt-caches");

/** session 导入/模板拉取后的提示词缓存对齐（清 file_cache 域）。 */
export const SessionPromptCaches = {
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    get fileCacheRepository() { return CoreContainer.get("fileCacheRepository"); },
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
        // file_cache 域的清一律经它的仓储行（fileCacheRepository）。
        try {
            const cleared = await this.fileCacheRepository.clear(sessionId);
            if (!cleared.ok) {
                log.warn(`best-effort 清空提示词缓存失败（session=${sessionId}）`, { error: cleared.error });
            }
        } catch (error) {
            log.warn(`best-effort 清空提示词缓存失败（session=${sessionId}）`, { error });
        }
    },

    /** 只清该 session 的 `file_cache` 域，失败沿 Result 交还。 */
    async clearFileCache(sessionId: string): Promise<Result<void, AppError>> {
        return this.fileCacheRepository.clear(sessionId);
    },
} as const;
