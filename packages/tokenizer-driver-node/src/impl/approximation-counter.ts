/**
 * approximation counter（family=heuristic）——「默认 gpt 分词器」兜底档：cl100k
 * 真分词器计数优先（逐块查注入的 L2 端口），连 cl100k 表都建不起来才退字符折算。
 *
 * 为什么不直接 `ceil(字符数 / 3.35)`：3.35 是**英文**口径，cl100k 实际约 1.64
 * token/字符（≈0.61 字符/token），折算对中文正文系统性低估 82%~84%。本计数器的
 * 读数恒 `estimated:true`（cl100k 对非 OpenAI 家族只是近似）——在已知是估算的
 * 前提下，用默认 cl100k 近似（误差 0.5% 量级）严格优于折算。字符折算是环境级
 * 故障（ranks 资源缺失）的最后一级，别无选择，且失败被缓存、TTL 窗口内不重试。
 *
 * web / sentencepiece 家族计数器加载失败时的降级读数同样委托本实现（原
 * `WebFamilyCount.fallbackCount` / `SentencePieceFamilyCount.fallbackCount` 的
 * 私有兜底已并入这里）。
 *
 * @module tokenizer-driver-node/impl/approximation-counter
 */

import { HeuristicTokenCounter, type TokenCountReading, type TokenCounter } from "@novel-master/core/tokenizer";
import type { TokenChunkCachePort } from "@novel-master/core/nmtp";
import { EncodingCache } from "./encoding-cache.js";
import { countChunksWithCache } from "../logic/count-chunks-with-cache.js";

/** 最后一级降级用的字符折算计数器（仅在 cl100k 表建不起来时才会走到）。 */
const charRatioCounter = new HeuristicTokenCounter();

/** heuristic 家族计数器：cl100k 优先 → 字符折算最后一级；读数恒估算档。 */
export class ApproximationCounter implements TokenCounter {
    readonly family = "heuristic" as const;

    constructor(private readonly chunks?: TokenChunkCachePort) {}

    async countText(text: string): Promise<TokenCountReading> {
        const encoding = EncodingCache.getDefault();
        if (encoding == null) {
            return charRatioCounter.countText(text);
        }
        return { tokenCount: countChunksWithCache(text, this.chunks, (chunk) => encoding.encode(chunk).length), estimated: true };
    }
}
