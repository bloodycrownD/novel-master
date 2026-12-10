/**
 * 从多轮 model round 中取末轮可用 promptTokens（usage 选取口径服务面）：
 * 规则体已按 §5.1 迁 internal/domain/component/tokenizer/last-prompt-usage.ts
 * （纯规则归零件层），本文件保留服务形态——类逐字转调规则本体，单例名
 * `LastPromptUsage` 不变，agent 装配消费零改动。
 *
 * @module service/tokenizer/last-prompt-usage.service
 */

import { LastPromptUsage as LastPromptUsageRule } from "@/internal/domain/component/tokenizer/last-prompt-usage.js";
import type { ModelRoundSummary } from "@/api/model/agent/agent-run-result.js";

export class DefaultLastPromptUsageService {
    /**
   * 自后向前扫描 rounds，返回最后一个有限数值的 `usage.promptTokens`（含合法 `0`）。
   * 禁止用 totalTokens / completion 冒充。
   *
   * nm-style: keep-local — usage 回锚判定（含合法 0、禁 completion 冒充）的单点口径
   */
    pick(rounds: readonly ModelRoundSummary[]): number | undefined {
        return LastPromptUsageRule.pick(rounds);
    }
}

export const LastPromptUsage = new DefaultLastPromptUsageService();
