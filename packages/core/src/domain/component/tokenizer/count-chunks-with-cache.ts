/**
 * L2 块平面计数（node / rn 两驱动共用件）：`ChunkSplitter.splitText(整串)` →
 * 逐块查注入端口 → miss 块经 `TokenizerTextCount.count` 现算 → 写回 → 求和。
 *
 * 块 = 句末贪吃 / 软边界 / 64 上限的确定性切分（与 core golden 同源）；编辑局部性
 * （改 5 字符仅 ~2 块 miss）与跨会话内容共享都建立在这个粒度上。scope 键与 hash
 * 由 manager 拼装绑定在注入端口里，本件不拼键、不管容量与淘汰。端口缺省时退化为
 * 无缓存的逐块现算（防 O(len²) 语义不变，只是没有跨调用复用）。
 *
 * @module domain/component/tokenizer/count-chunks-with-cache
 */

import { ChunkSplitter } from "@/infra/tokenizer/logic/chunk-splitter.js";
import { TokenizerTextCount } from "@/infra/tokenizer/logic/count-text-with-tokenizer.js";
import type { TokenChunkCachePort } from "@/domain/repo/tokenizer/port/token-chunk-cache.port.js";

/** 块计数统计槽（可选收集）：块总数与 miss 数——rn 探针的 L2 命中率取自这里。 */
export interface ChunkCountStats {
    chunkTotal: number;
    chunkMisses: number;
}

// nm-style: keep-bare — 无状态单函数（§9.3 裸函数形态），node/rn 两驱动的精确档与兜底档共用，不分组。
/** 块级计数：端口在场按块查/写，缺省退化为无缓存的逐块现算。 */
export function countChunksWithCache(text: string, chunks: TokenChunkCachePort | undefined, encodeText: (text: string) => number, stats?: ChunkCountStats): number {
    let total = 0;
    for (const chunk of ChunkSplitter.splitText(text)) {
        if (stats != null) stats.chunkTotal += 1;
        const hit = chunks?.lookup(chunk);
        if (hit !== undefined) {
            total += hit;
            continue;
        }
        if (stats != null) stats.chunkMisses += 1;
        const count = TokenizerTextCount.count(encodeText, chunk);
        chunks?.record(chunk, count);
        total += count;
    }
    return total;
}
