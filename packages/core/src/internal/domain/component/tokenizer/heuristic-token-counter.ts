/**
 * 字符折算计数器（core 无驱动注册时的 approximation 兜底）——SillyTavern
 * CHARACTERS_PER_TOKEN_RATIO 口径。
 *
 * @module domain/component/tokenizer/heuristic-token-counter
 */

import type { TokenCountReading, TokenCounter } from "@/internal/domain/repo/tokenizer/port/token-counter.port.js";
import { CHARACTERS_PER_TOKEN_RATIO, HeuristicTokenCount } from "@/api/common/tokenizer/heuristic-token-count.js";

// 驱动出口（api/driver/nmtp）按基线锁从本文件取 CHARACTERS_PER_TOKEN_RATIO：公式单源已平移
// api/common/tokenizer/heuristic-token-count.ts，此处 re-export 保持既有引用面零改动。
export { CHARACTERS_PER_TOKEN_RATIO, HeuristicTokenCount };

/** 字符折算计数器（读数恒估算档：estimated:true——它不是任何模型自身的真分词器）。 */
export class HeuristicTokenCounter implements TokenCounter {
    readonly family = "heuristic" as const;

    async countText(text: string): Promise<TokenCountReading> {
        return { tokenCount: HeuristicTokenCount.estimate(text), estimated: true };
    }
}
