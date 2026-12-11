/**
 * tiktoken 家族计数器（family=tiktoken）——gpt 系「用哪张编码表」的两跳解析
 * （`TokenizerFamilyResolver.toTiktokenModel` + 官方映射）内聚在构造里，调用方不可见（D3）。
 *
 * 计数口径照搬原驱动 `count()` 的 tiktoken 分支：`countOpenAiStyleMessages(encoding,
 * [wrap("")], model)` 求纯 overhead + content 按 L2 块求和——
 *
 * ```
 * 分块口径 = countOpenAiStyleMessages(encoding, [wrap("")], model)  // 纯 overhead
 *         + Σ L2(块)                                               // content 分块求和
 * ```
 *
 * 空串 content 的 `w("") === 0`（增量计数器空串短路、不调 encode），所以 overhead
 * 恰好等于 perMessage + w(role) + tail——公式零复刻、零漂移（将来 core 公式变这里
 * 自动跟）。数值与整串口径差 ≤1%（T-TC5 对拍）。
 *
 * cr-tok-1：auto 下模型自身解析不出 tiktoken 家族（override 强制档）时，算的是
 * cl100k 对非 OpenAI 家族的**近似**，读数必须如实标 `estimated:true`——若谎报
 * est:false，上层会按精确档处理：标签漏掉 `gpt ≈`、L1 把条目收进 pendingWrites
 * 跨重启落 KKV。gpt 系模型（auto 即 tiktoken）不受影响，仍为精确档 est:false。
 *
 * 编码表是**进程级单例**（encoding-cache）：构造时选定、共享句柄，任何持有方都
 * 不得 `free()`。表建不起来（TTL 失败缓存）时降级到 approximation counter
 * （cl100k 近似，同一份 L2 端口），`estimated:true`。
 *
 * @module tokenizer-driver-node/impl/tiktoken-family-counter
 */

import { ChunkCount, OpenAiStyleMessageCount } from "@novel-master/core/common";
import { TokenizerFamilyResolver, type TokenCountReading, type TokenCounter } from "@novel-master/core/driver/nmtp";
import { CoreServices } from "@novel-master/core/registry";

const promptUsage = CoreServices.get("promptUsage");

import type { TokenCounterFactoryDeps } from "@novel-master/core/driver/nmtp";
import type { Tiktoken } from "tiktoken";
import { EncodingCache } from "./encoding-cache.js";
import { ApproximationCounter } from "./approximation-counter.js";

/** OpenAI 协议家族计数器：编码表在构造时选定，countText 只数文本。 */
export class TiktokenFamilyCounter implements TokenCounter {
    readonly family = "tiktoken" as const;

    private readonly tiktokenModel: string;
    private readonly encoding: Tiktoken | null;
    private readonly forcedCaliber: boolean;
    private readonly approximation: ApproximationCounter;

    constructor(private readonly deps: TokenCounterFactoryDeps) {
        this.tiktokenModel = TokenizerFamilyResolver.toTiktokenModel(deps.model.vendorModelId);
        this.encoding = EncodingCache.forModel(this.tiktokenModel);
        this.forcedCaliber = TokenizerFamilyResolver.resolve(deps.model.vendorModelId, "auto") !== "tiktoken";
        this.approximation = new ApproximationCounter(deps.chunks);
    }

    async countText(text: string): Promise<TokenCountReading> {
        if (this.encoding == null) {
            // 模型名不被 tiktoken 认识（编码表建不起来）→ 仍走真分词器近似，
            // 只是降级到默认 cl100k，而不是退回字符折算。
            return this.approximation.countText(text);
        }
        const encoding = this.encoding;
        const overhead = OpenAiStyleMessageCount.count(encoding, [promptUsage.wrapSerializedPromptAsSystemMessage("")], this.tiktokenModel);
        return { tokenCount: overhead + ChunkCount.withCache(text, this.deps.chunks, (chunk) => encoding.encode(chunk).length), estimated: this.forcedCaliber };
    }
}
