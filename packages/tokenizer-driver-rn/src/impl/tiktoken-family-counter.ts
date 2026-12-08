/**
 * tiktoken 家族计数器（rn 驱动注册版）——gpt 系的原生优先三层回退：
 * Android DJL 词表直编码整串（原生 executor 不占 Hermes 主线程）→ js-tiktoken
 * （overhead + L2 块流程）→ cl100k 近似兜底。编码名的两跳解析（模型→编码表，
 * D3 调用方不可见）经 `TokenizerFamilyResolver` 单源内聚在本实现与
 * `encoding.ts`，调用方只见「给文本，返回 token 数」。
 *
 * cr-tok-1（账 10，本文件补上 rn 侧缺失的语义）：override 强制档必须如实标
 * `estimated:true`。当 tiktoken 身份来自 override 强制（读口对 WEB/SP 家族传
 * "tiktoken"，或用户显式强制）而非模型自身解析时，读的是 cl100k/o200k 对非
 * OpenAI 家族的**近似**，不是该家族真分词器读数——若谎报精确，上层会按精确档
 * 处理：标签漏掉 `gpt ≈`、压缩阈值跳过 0.85 保守系数、L1 还会把条目收进
 * pendingWrites 跨重启落 KKV。判定口径与 node 侧同款：auto 下模型自身解析不出
 * tiktoken 家族 ⇒ 身份来自强制；gpt 系模型（auto 即 tiktoken）不受影响。
 *
 * 取消语义：原生档被取消时桥抛 core `TokenCountCancelledError`，本实现不得
 * 吞成兜底重算（C3）——探针壳记日志后原样再抛。
 *
 * @module tokenizer-driver-rn/impl/tiktoken-family-counter
 */
import { TokenizerFamilyResolver } from "@novel-master/core/driver/nmtp";
import { createPromptUsage } from "@novel-master/core/factory";

const promptUsage = createPromptUsage();

import type { TokenCountReading, TokenCounter, TokenizerFamily } from "@novel-master/core/driver/nmtp";
import type { TokenCounterFactoryDeps } from "@novel-master/core/driver/nmtp";
import type { RnTokenEncoding } from "./encoding-cache.js";
import { EncodingCache } from "./encoding-cache.js";
import { AndroidNativeBridge } from "../android-native-bridge.js";
import { Encoding } from "../encoding.js";
import { CounterShared } from "./counter-shared.js";

/** per-message overhead：core 公式对**空 content** 的包装串计数（空串在增量计数器里短路不调 encode，恰剩 perMessage + w(role) + tail）。 */
function messageOverhead(encoding: RnTokenEncoding, tiktokenModel: string): number {
    return promptUsage.countOpenAiStyle(encoding, [promptUsage.wrapSerializedPromptAsSystemMessage("")], tiktokenModel);
}

export class TiktokenFamilyCounter implements TokenCounter {
    readonly family: TokenizerFamily = "tiktoken";

    constructor(private readonly deps: TokenCounterFactoryDeps) {}

    /**
     * gpt 系的原生优先三层回退（token-count-perf-r2）：
     * ① Android DJL 词表整串直编码 + JS 补 per-message overhead（~7 token 常数，
     *   公式单源保持在 TS，Kotlin 不复刻；对拍门 T-G2 已验证与 js-tiktoken 裸
     *   encode 同值域）——null = 这一轮不归原生管（原生不可用 / 编码名出界 / js
     *   表缺失，overhead 公式需要真表），取消异常原样穿透（桥抛 core 哨兵，
     *   这条链无 catch）；
     * ② js-tiktoken：overhead（空 content 包装串计数）+ content 按 ChunkSplitter
     *   块求和过 manager 注入的 L2 端口（数值与整串口径差 ≤1%，T-TC5）；
     * ③ cl100k 近似兜底（出界 / 表建不起来 / encode 失败；编码表是共享单例句柄，
     *   绝不 free()）。
     */
    async countText(text: string): Promise<TokenCountReading> {
        const probe = CounterShared.newProbe();
        const t0 = Date.now();
        try {
            const { vendorModelId } = this.deps.model;
            // cr-tok-1 判定（单点）：auto 下模型自身解析不出 tiktoken 家族 ⇒ 身份来自
            // override 强制。两条回退链共用：原生档直编码的也是 cl100k/o200k 词表，
            // 对强制家族同样是近似，estimated 不能例外。
            const forced = TokenizerFamilyResolver.resolve(vendorModelId, "auto") !== "tiktoken";
            // ① 原生档。编码名出界（p50k/r50k 等两表域外）时不发起过桥（cr2-B-08③）；
            // js 表建不起来时 overhead 公式也算不了，整个精确档都进不去——**已知耦合
            // （cr2-B-10）**：overhead 公式单源在 TS 意味着原生路线与 JS 编码表可用性
            // 强耦合，表缺时即便原生词表就在包里也会落近似。排查「gpt 为何掉
            // estimated:true」先查这里；解耦方案（overhead 闭式）留作后续迭代。
            let nativeCount: number | null = null;
            if (AndroidNativeBridge.isTokenizerAvailable()) {
                const encName = Encoding.resolve(vendorModelId);
                const encoding = encName == null ? null : EncodingCache.get(encName);
                if (encName != null && encoding != null) {
                    const overhead = messageOverhead(encoding, TokenizerFamilyResolver.toTiktokenModel(vendorModelId));
                    // vendorModelId 槽在 gpt 档承载编码名（Kotlin 侧 family=="tiktoken"
                    // 时解释为编码名选词表，见 TokenizerModule.encodingNameFor）。
                    const request = CounterShared.buildNativeCountRequest({
                        serialized: text,
                        family: "tiktoken",
                        vendorModelId: encName,
                        sessionId: this.deps.model.sessionId,
                    });
                    const nativeResult = await AndroidNativeBridge.countPrompt(request);
                    if (nativeResult != null) {
                        nativeCount = nativeResult.tokenCount + overhead;
                    }
                }
            }
            if (nativeCount != null) {
                probe.route = "native-gpt";
                const reading = { tokenCount: nativeCount, estimated: forced };
                CounterShared.probeLog(`[nm-tok-js] family=tiktoken chars=${text.length} ms=${Date.now() - t0} route=${probe.route} est=${reading.estimated} l2Hit=${probe.chunkTotal - probe.chunkMisses}/${probe.chunkTotal}`);
                return reading;
            }
            // ② JS 档：overhead（空 content 包装串计数）+ content 按 ChunkSplitter 块
            // 求和过 manager 注入的 L2 端口（数值与整串口径差 ≤1%，T-TC5）。编码表是
            // 共享单例句柄，绝不 free()，生命周期由缓存层统一持有。
            const encName = Encoding.resolve(vendorModelId);
            const encoding = encName == null ? null : EncodingCache.get(encName);
            let reading: TokenCountReading;
            if (encoding == null) {
                // ③ 出界（p50k/r50k 等两表域外编码）或表建不起来 → 走 cl100k 兜底并如实
                // 报近似：cl100k 对这些模型只是近似，冒充精确会让压缩阈值跳过 0.85 安全系数。
                probe.route = "fallback";
                reading = { tokenCount: promptUsage.countChunksApproximate(text, this.deps.chunks, EncodingCache.get("cl100k_base"), probe), estimated: true };
            } else {
                try {
                    reading = { tokenCount: messageOverhead(encoding, TokenizerFamilyResolver.toTiktokenModel(vendorModelId)) + promptUsage.countChunksWithCache(text, this.deps.chunks, (t) => encoding.encode(t).length, probe), estimated: forced };
                } catch {
                    probe.route = "fallback";
                    reading = { tokenCount: promptUsage.countChunksApproximate(text, this.deps.chunks, EncodingCache.get("cl100k_base"), probe), estimated: true };
                }
            }
            CounterShared.probeLog(`[nm-tok-js] family=tiktoken chars=${text.length} ms=${Date.now() - t0} route=${probe.route} est=${reading.estimated} l2Hit=${probe.chunkTotal - probe.chunkMisses}/${probe.chunkTotal}`);
            return reading;
        } catch (error) {
            CounterShared.probeLog(`[nm-tok-js] family=tiktoken chars=${text.length} ms=${Date.now() - t0} route=${probe.route} thrown=${error instanceof Error ? error.name : "unknown"}`);
            // nm-throw: keep — 探针日志壳的再抛：失败统计后原样上行（取消哨兵沿此穿透，实现不得吞成兜底重算，C3）
            throw error;
        }
    }
}
