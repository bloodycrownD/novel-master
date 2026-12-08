/**
 * approximation counter（family=heuristic）——「默认 gpt 分词器」兜底档：cl100k
 * 真分词器计数优先（逐块查注入的 L2 端口），连 cl100k 表都建不起来才退字符折算。
 * 计数主体单源在 core `ChunkCount.approximate`（node / rn 两驱动的同构兜底曾各写
 * 一份，收敛后只剩 core 一份；「为什么不直接折算」的口径依据也住在那边）。
 *
 * web / sentencepiece 家族计数器加载失败时的降级读数同样委托本实现（原
 * `WebFamilyCount.fallbackCount` / `SentencePieceFamilyCount.fallbackCount` 的
 * 私有兜底已并入这里）。
 *
 * @module tokenizer-driver-node/impl/approximation-counter
 */

import { type TokenCountReading, type TokenCounter } from "@novel-master/core/driver/nmtp";
import { createPromptUsage } from "@novel-master/core/factory";

const promptUsage = createPromptUsage();

import type { TokenChunkCachePort } from "@novel-master/core/driver/nmtp";
import { EncodingCache } from "./encoding-cache.js";

/** heuristic 家族计数器：cl100k 优先 → 字符折算最后一级；读数恒估算档。 */
export class ApproximationCounter implements TokenCounter {
    readonly family = "heuristic" as const;

    constructor(private readonly chunks?: TokenChunkCachePort) {}

    async countText(text: string): Promise<TokenCountReading> {
        return { tokenCount: promptUsage.countChunksApproximate(text, this.chunks, EncodingCache.getDefault()), estimated: true };
    }
}
