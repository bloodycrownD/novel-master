/**
 * Web tokenizer 家族计数器（@agnai/web-tokenizers）——claude / qwen2 / deepseek /
 * glm 四家族一个实现，内部按 family 选 JSON 资产；整串计数、不切块（这两族走
 * JSON 资产，块粒度对它们没有意义），重复刷新由 manager 的 L1 整串缓存挡。
 *
 * 加载失败时读数退到 approximation counter（cl100k 真计数 → 字符折算最后一级）
 * 并如实标 `estimated:true`——cl100k 对这些家族只是近似，manager 据此把 counterKind
 * 归一为 heuristic，家族名不冒充精确读数（fallback-caliber-align C 线）。
 *
 * @module tokenizer-driver-node/impl/web-tokenizer-family-counter
 */

import { Tokenizer } from "@agnai/web-tokenizers";
import { type TokenCountReading, type TokenCounter, type TokenizerFamily } from "@novel-master/core/driver/nmtp";
import { CoreServices } from "@novel-master/core/registry";

const promptUsage = CoreServices.get("promptUsage");

import { ApproximationCounter } from "./approximation-counter.js";
import { WebTokenizerPrompt } from "./web-tokenizer-prompt.js";
import { TokenizerAssetPaths } from "../logic/tokenizer-asset-paths.js";
import { NodeTokenizerLoader } from "../node-tokenizer-loader.js";

/** Web tokenizer 家族（`constructor` 与注册工厂的 cast 共用）。 */
export type WebTokenizerFamily = Exclude<TokenizerFamily, "heuristic" | "tiktoken" | "gemma">;

/** ST-aligned web 家族计数器：懒加载 JSON 资产，加载失败退 cl100k 近似。 */
export class WebTokenizerFamilyCounter implements TokenCounter {
    readonly family: TokenizerFamily;
    private instance: Tokenizer | null = null;
    private loadError = false;
    private readonly approximation = new ApproximationCounter();

    constructor(private readonly familyName: WebTokenizerFamily) {
        this.family = familyName;
    }

    /** nm-style: keep-local — 懒加载状态机（instance 缓存 + loadError 锁存），内联会把错误缓存塞进计数路径。 */
    private async getInstance(): Promise<Tokenizer | null> {
        if (this.instance != null) {
            return this.instance;
        }
        if (this.loadError) {
            return null;
        }
        const paths = TokenizerAssetPaths.forFamily(this.familyName);
        if (paths == null || paths.kind !== "json") {
            this.loadError = true;
            return null;
        }
        const loader = NodeTokenizerLoader.get();
        try {
            const primary = loader.readJson(paths.primary);
            this.instance = await Tokenizer.fromJSON(primary);
            return this.instance;
        } catch {
            if (paths.fallback != null) {
                try {
                    const fallback = loader.readJson(paths.fallback);
                    this.instance = await Tokenizer.fromJSON(fallback);
                    return this.instance;
                } catch {
                    this.loadError = true;
                    return null;
                }
            }
            this.loadError = true;
            return null;
        }
    }

    /** 真计数读数；加载失败时降级 approximation（cl100k 近似，estimated:true）。 */
    async countText(text: string): Promise<TokenCountReading> {
        const instance = await this.getInstance();
        if (instance == null) {
            return this.approximation.countText(text);
        }
        const wrapped = promptUsage.wrapSerializedPromptAsSystemMessage(text);
        return { tokenCount: WebTokenizerPrompt.count((t) => instance.encode(t), [wrapped]), estimated: false };
    }
}
