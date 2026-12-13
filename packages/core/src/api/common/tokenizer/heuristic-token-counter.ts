/**
 * 字符折算计数器（core 无驱动注册时的 approximation 兜底）——SillyTavern
 * CHARACTERS_PER_TOKEN_RATIO 口径。
 *
 * 自 internal/domain/component/tokenizer/heuristic-token-counter.ts 逐字搬入
 * （驱动系统整改：启发式估算计数器是服务自己的兜底，不是驱动）；折算比单源
 * 就是同目录 heuristic-token-count.ts 的 CHARACTERS_PER_TOKEN_RATIO，不再另留一份。
 *
 * @module api/common/tokenizer/heuristic-token-counter
 */

import type { TokenCountReading, TokenCounter } from "@/api/driver/nmtp.js";
import { HeuristicTokenCount } from "./heuristic-token-count.js";

/** 字符折算计数器（读数恒估算档：estimated:true——它不是任何模型自身的真分词器）。 */
export class HeuristicTokenCounter implements TokenCounter {
    readonly family = "heuristic" as const;

    async countText(text: string): Promise<TokenCountReading> {
        return { tokenCount: HeuristicTokenCount.estimate(text), estimated: true };
    }
}
