/**
 * SentencePiece 家族计数器（@agnai/sentencepiece-js）——gemma（node 独有：
 * Android 无 SP native，gemma 在那端走转换后的 HF json）。
 *
 * `.model` 资产整串计数、不切块（块粒度对 SP 模型没有意义），重复刷新由 manager
 * 的 L1 整串缓存挡。加载失败时读数退到 approximation counter（cl100k 真计数 →
 * 字符折算最后一级）并如实标 `estimated:true`——manager 据此把 counterKind 归一为
 * heuristic，家族名不冒充精确读数。
 *
 * @module tokenizer-driver-node/impl/sentencepiece-family-counter
 */

import { SentencePieceProcessor } from "@agnai/sentencepiece-js";
import type { TokenCountReading, TokenCounter } from "@novel-master/core/driver/nmtp";
import { ApproximationCounter } from "./approximation-counter.js";
import { TokenizerAssetPaths } from "../logic/tokenizer-asset-paths.js";
import { NodeTokenizerLoader } from "../node-tokenizer-loader.js";

/** SentencePiece 家族计数器：懒加载 `.model` 资产，加载失败退 cl100k 近似。 */
export class SentencepieceFamilyCounter implements TokenCounter {
    readonly family = "gemma" as const;
    private processor: SentencePieceProcessor | null = null;
    private loadError = false;
    private readonly approximation = new ApproximationCounter();

    /** nm-style: keep-local — 懒加载状态机（processor 缓存 + loadError 锁存），内联会把错误缓存塞进计数路径。 */
    private async getProcessor(): Promise<SentencePieceProcessor | null> {
        if (this.processor != null) {
            return this.processor;
        }
        if (this.loadError) {
            return null;
        }
        const paths = TokenizerAssetPaths.forFamily("gemma");
        if (paths == null || paths.kind !== "model") {
            this.loadError = true;
            return null;
        }
        try {
            const loader = NodeTokenizerLoader.get();
            const proc = new SentencePieceProcessor();
            await proc.load(loader.readModel(paths.primary));
            this.processor = proc;
            return proc;
        } catch {
            this.loadError = true;
            return null;
        }
    }

    /** 真计数读数；加载失败时降级 approximation（cl100k 近似，estimated:true）。 */
    async countText(text: string): Promise<TokenCountReading> {
        const proc = await this.getProcessor();
        if (proc == null) {
            return this.approximation.countText(text);
        }
        return { tokenCount: proc.encodeIds(text).length, estimated: false };
    }
}
