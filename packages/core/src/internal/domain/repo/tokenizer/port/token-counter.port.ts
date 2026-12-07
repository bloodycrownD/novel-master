/**
 * 家族计数器契约（repo/port）——一个家族一个实现，实现方可以是纯 JS、词表资产
 * 或原生桥；家族纯类型在 `domain/model/tokenizer/tokenizer-family`。
 *
 * @module domain/repo/tokenizer/port/token-counter.port
 */

import type { TokenizerFamily } from "@/internal/domain/model/tokenizer/tokenizer-family.js";

/** 一次计数读数。estimated=false 仅当读数来自该家族自己的真分词器。 */
export interface TokenCountReading {
    readonly tokenCount: number;
    readonly estimated: boolean;
}

/** 家族计数器契约（repo）：一个家族一个实现；实现方可以是纯 JS、词表资产或原生桥。 */
export interface TokenCounter {
    /** 本实现注册的家族。 */
    readonly family: TokenizerFamily;
    /**
   * 纯文本计数。实现方自行保证防 O(len²)（分块/增量）与取消穿透（C1/C3）：
   * 计数被取消时以 `TokenCountCancelledError` 沿异常通道穿透，**任何实现不得把
   * 取消吞成兜底重算**。
   */
    countText(text: string): Promise<TokenCountReading>;
}
