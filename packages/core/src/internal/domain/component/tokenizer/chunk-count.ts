/**
 * L2 块平面计数（node / rn 两驱动共用件）：`ChunkSplitter.splitText(整串)` →
 * 逐块查注入端口 → miss 块经 `TokenizerTextCount.count` 现算 → 写回 → 求和。
 *
 * 块 = 句末贪吃 / 软边界 / 64 上限的确定性切分（与 core golden 同源）；编辑局部性
 * （改 5 字符仅 ~2 块 miss）与跨会话内容共享都建立在这个粒度上。scope 键与 hash
 * 由 manager 拼装绑定在注入端口里，本件不拼键、不管容量与淘汰。端口缺省时退化为
 * 无缓存的逐块现算（防 O(len²) 语义不变，只是没有跨调用复用）。
 *
 * 近似档（{@link ChunkCount.approximate}）与精确档（{@link ChunkCount.withCache}）
 * 同住一处：node / rn 两驱动的「默认 gpt 近似兜底」曾各写一份同构逻辑，收敛后只剩
 * 这一份。为什么兜底优先 cl100k 真分词器而不是直接折算——3.35 是**英文**口径，
 * cl100k 对中文正文约 1.64 token/字符，折算系统性低估 82%~84%；在已知是估算的
 * 前提下（读数恒 `estimated:true`），cl100k 近似（误差 0.5% 量级）严格优于折算。
 * 字符折算是环境级故障（ranks 资源缺失、TTL 窗口内不重试）的最后一级，别无选择。
 *
 * @module domain/component/tokenizer/chunk-count
 */

import { ChunkSplitter } from "@/internal/infra/tokenizer/logic/chunk-splitter.js";
import { TokenizerTextCount } from "@/internal/infra/tokenizer/logic/count-text-with-tokenizer.js";
import { HeuristicTokenCount } from "./heuristic-token-counter.js";
import type { TokenChunkCachePort } from "@/internal/domain/repo/tokenizer/port/token-chunk-cache.port.js";

/** 块计数统计槽（可选收集）：块总数与 miss 数——rn 探针的 L2 命中率取自这里。 */
export interface ChunkCountStats {
    chunkTotal: number;
    chunkMisses: number;
}

/** 近似档注入的编码表最小契约（WASM tiktoken / js-tiktoken 都满足）；null = 表建不起来。 */
export type ApproxEncoding = { encode(text: string): { readonly length: number } };

/** L2 块平面计数件（双驱动共用）：精确档查缓存逐块计，近似档编码表优先、折算兜底。 */
export const ChunkCount = {
    /** 块级计数：端口在场按块查/写，缺省退化为无缓存的逐块现算。 */
    withCache(text: string, chunks: TokenChunkCachePort | undefined, encodeText: (text: string) => number, stats?: ChunkCountStats): number {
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
    },

    /**
     * 近似档：编码表在场经 {@link ChunkCount.withCache} 真分词器计数，缺省退字符折算最后一级。
     * nm-style: keep-public — 近似档兜底口径（编码表优先、字符折算仅作环境级故障最后一级，见模块头）是双驱动共用的判据；唯一生产调用方 api/service/tokenizer 的 default-prompt-usage.service 只消费读数、不拥有该口径。
     */
    approximate(text: string, chunks: TokenChunkCachePort | undefined, encoding: ApproxEncoding | null, stats?: ChunkCountStats): number {
        if (encoding == null) {
            return HeuristicTokenCount.estimate(text);
        }
        return ChunkCount.withCache(text, chunks, (t) => encoding.encode(t).length, stats);
    },
} as const;
