/**
 * 从多轮 model round 中取末轮可用 promptTokens（usage 选取口径单源）。
 *
 * @module service/tokenizer/last-prompt-usage.service
 */

import type { ModelRoundSummary } from "@/api/model/agent/agent-run-result.js";

export const LastPromptUsage = {
    /**
   * 自后向前扫描 rounds，返回最后一个有限数值的 `usage.promptTokens`（含合法 `0`）。
   * 禁止用 totalTokens / completion 冒充。
   *
   * nm-style: keep-local — usage 回锚判定（含合法 0、禁 completion 冒充）的单点口径
   */
    pick(rounds: readonly ModelRoundSummary[]): number | undefined {
        for (let i = rounds.length - 1; i >= 0; i--) {
            const p = rounds[i]?.usage?.promptTokens;
            if (typeof p === "number" && Number.isFinite(p)) {
                return p;
            }
        }
        return undefined;
    },
} as const;
