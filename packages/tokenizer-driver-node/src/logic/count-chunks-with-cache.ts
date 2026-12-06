/**
 * L2 块平面计数（node 驱动入口）：块循环主体单源在 core（`countChunksWithCache`），
 * 本文件只保留 node 驱动的缺省口径策略——未注入 L2 端口时整串一次增量计数（省
 * 一遍切分扫描；防 O(len²) 语义不变，只是没有跨调用复用），注入则逐块查/写。
 *
 * @module tokenizer-driver-node/logic/count-chunks-with-cache
 */

import { TokenizerTextCount, countChunksWithCache as countChunksThroughL2 } from "@novel-master/core/tokenizer";
import type { TokenChunkCachePort } from "@novel-master/core/nmtp";

// nm-style: keep-bare — 无状态单函数（§9.3 裸函数形态），tiktoken 精确档与
// approximation 兜底档两个消费方共用，不分组。
/** 块级计数：端口缺省走整串一次增量计数，注入则委托 core 块计数件逐块查/写。 */
export function countChunksWithCache(text: string, chunks: TokenChunkCachePort | undefined, encodeText: (text: string) => number): number {
    if (chunks == null) {
        return TokenizerTextCount.count(encodeText, text);
    }
    return countChunksThroughL2(text, chunks, encodeText);
}
