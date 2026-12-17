/**
 * session scope 导入后的提示词缓存对齐四件套。
 *
 * 清空 `rule_snapshot` + `file_cache` 两域、失效 prompt token cache、
 * 失效工具调用数缓存（usage_stats.toolUseCount 写哨兵——导入可能带入
 * 含 tool_use 的消息，陈旧计数不得续命）。
 *
 * @module domain/manager/vfs/clear-session-prompt-caches
 */

import { SESSION_KKV_DOMAIN_FILE_CACHE, SESSION_KKV_DOMAIN_RULE_SNAPSHOT, SESSION_KKV_DOMAIN_USAGE_STATS, USAGE_STATS_TOOL_USE_COUNT_KEY } from "@/api/model/session-kkv/session-kkv-domains.js";
import { SessionApiPromptTokenEntry } from "@/internal/domain/repository/tokenizer/impl/session-api-prompt-token-store.repository.js";
import { LogFactory } from "@/api/common/log/logger.js";
import { CoreContainer } from "@/api/registry/core-container.js";

const log = LogFactory.create("vfs.clear-session-prompt-caches");

/** session 导入后的提示词缓存对齐集合（清两域 + 失效 token/工具计数缓存）。 */
export const SessionPromptCaches = {
    /**
   * 清空该 session 的 `rule_snapshot` + `file_cache` 两域，并失效 prompt token cache。
   *
   * 顺序与置位 / 压缩（run-compaction / message-transcript-effects）的三件套一致，
   * 但错误口径与置位**有意不同**：这里整体 try/catch 吞错 + `console.warn`
   * （best-effort）——调用时机是导入事务成功提交之后，文件已落库，缓存对齐失败
   * 只影响下一次提示词重评估，不应让导入报错；**置位**清空失败意味着会话状态
   * 错乱，裸 await 上抛是刻意的（压缩侧同样吞错 warn——见
   * run-compaction 头注释，压缩侧的清域也是 best-effort）。
   */
    async clear(sessionId: string): Promise<void> {
        // 对象装配拍板②：会话 KKV 是登记表内部行，方法签名里的依赖参数改类内经
        // CoreContainer 取值（无状态 helper 对象，取值收在方法体内）。
        const sessionKkv = CoreContainer.get("sessionKkv");
        try {
            const ruleCleared = await sessionKkv.clearDomain(sessionId, SESSION_KKV_DOMAIN_RULE_SNAPSHOT);
            if (!ruleCleared.ok) {
                log.warn(`best-effort 清空提示词缓存失败（session=${sessionId}）`, { error: ruleCleared.error });
                return;
            }
            const fileCleared = await sessionKkv.clearDomain(sessionId, SESSION_KKV_DOMAIN_FILE_CACHE);
            if (!fileCleared.ok) {
                log.warn(`best-effort 清空提示词缓存失败（session=${sessionId}）`, { error: fileCleared.error });
                return;
            }
            // API prompt 占用双删（进程内热层 + prompt_tokens 域行）：导入后提示词
            // 全变，落库的旧占用若残留会在重启后被读回、按 api 口径参与阈值判定。
            await SessionApiPromptTokenEntry.invalidate(sessionKkv, sessionId);
            // 工具调用数缓存一并失效（导入可能带入含 tool_use 的消息，best-effort）。
            // 写哨兵空串而非 delete（读口回填前按原值复核，
            // 哨兵与该协议配套）。
            const saved = await sessionKkv.set(sessionId, SESSION_KKV_DOMAIN_USAGE_STATS, USAGE_STATS_TOOL_USE_COUNT_KEY, "");
            if (!saved.ok) {
                log.warn(`best-effort 清空提示词缓存失败（session=${sessionId}）`, { error: saved.error });
            }
        } catch (error) {
            log.warn(`best-effort 清空提示词缓存失败（session=${sessionId}）`, { error });
        }
    },
} as const;
