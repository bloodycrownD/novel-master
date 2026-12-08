/**
 * WEB 家族的原生计数器（claude / gemma / qwen2 / deepseek / glm 五家族一个
 * 实现类，家族在构造时绑定）：Android NovelMasterTokenizer 整串直编码优先
 * （Hermes 跑不动 @agnai 词表，rn 驱动不引 JS 词表资产）。
 *
 * 失败退到哪一步（本类自决）：
 * 1. 原生不可用（iOS / 未链接模块）→ JS cl100k 近似兜底；
 * 2. 原生词表缺失 / 加载失败（桥 resolve null 或非取消 reject → 桥收 null）
 *    → 先试**原生 cl100k 近似**（口径与 JS 兜底完全一致——同样是 cl100k、同样
 *    报 estimated:true，压缩阈值照乘 0.85，但算力在原生 executor 上、毫秒级；
 *    真机实测 gemini 107K 字符落 JS 分块要 7.9s 且全程占住 Hermes 主线程），
 *    原生近似也不可用再落 JS cl100k 兜底；
 * 3. **取消是唯一的异常通道**：桥识别到 Kotlin 的 TOKENIZER_COUNT_CANCELLED
 *    reject 时抛 core `TokenCountCancelledError`，本实现**不得**把它当成「原生
 *    返回 null」而落进兜底重算——那等于先占原生队列再烧一次 JS 线程，比不取消
 *    更贵。await 链上没有任何把异常折算成读数的 catch（唯一的 catch 是探针日志
 *    壳，记完原样再抛）：异常穿透到 manager 与调用方（tokenizer-native-cancel
 *    不变量）。
 *
 * 原生档整串一次算完（Android 侧整串计数、不切块），**不消费注入的 L2 块缓存
 * 端口**；L1 整串缓存的上移拦截在 manager（命中不过桥）。
 *
 * @module tokenizer-driver-rn/impl/native-family-counter
 */
import { type TokenCountReading, type TokenCounter } from "@novel-master/core/driver/nmtp";
import { createPromptUsage } from "@novel-master/core/factory";

const promptUsage = createPromptUsage();

import type { TokenCounterFactoryDeps } from "@novel-master/core/driver/nmtp";
import type { TokenizerFamily } from "@novel-master/core/driver/nmtp";
import { AndroidNativeBridge } from "../android-native-bridge.js";
import { EncodingCache } from "./encoding-cache.js";
import { CounterShared } from "./counter-shared.js";

export class NativeFamilyCounter implements TokenCounter {
    readonly family: TokenizerFamily;

    constructor(private readonly deps: TokenCounterFactoryDeps, family: TokenizerFamily) {
        this.family = family;
    }

    async countText(text: string): Promise<TokenCountReading> {
        const probe = CounterShared.newProbe();
        const t0 = Date.now();
        try {
            if (AndroidNativeBridge.isTokenizerAvailable()) {
                // 取消例外（见文件头）：无 try/catch，取消哨兵原样穿透；非取消失败
                // 由桥内 catch→null 承接，落原生 cl100k 近似。
                const request = CounterShared.buildNativeCountRequest({
                    serialized: text,
                    family: this.family,
                    vendorModelId: this.deps.model.vendorModelId,
                    sessionId: this.deps.model.sessionId,
                });
                const nativeResult = await AndroidNativeBridge.countPrompt(request);
                if (nativeResult != null) {
                    probe.route = "native";
                    CounterShared.probeLog(`[nm-tok-js] family=${this.family} chars=${text.length} ms=${Date.now() - t0} route=${probe.route}`);
                    return { tokenCount: nativeResult.tokenCount, estimated: nativeResult.estimated };
                }
                // 原生词表缺失 / 加载失败：先试原生 cl100k 近似（算力留原生，标签近似档）。
                const nativeApprox = await CounterShared.nativeHeuristicCount(text, this.deps.model.sessionId, probe);
                if (nativeApprox != null) {
                    CounterShared.probeLog(`[nm-tok-js] family=${this.family} chars=${text.length} ms=${Date.now() - t0} route=${probe.route}`);
                    return { tokenCount: nativeApprox, estimated: true };
                }
            }
            // 原生不可用（iOS / 未链接模块）或两段原生都失败 → JS cl100k 兜底。
            // **必须**报 estimated:true（manager 归一后 counterKind="heuristic"）而不是
            // 家族名：这里跑的是 cl100k 近似，不是该家族的真 tokenizer。报家族名会让
            // 压缩阈值把它当成「家族级精确读数」而不乘 0.85 安全系数，等于拿一个近似
            // 值卡精确阈值——而 cl100k 对 claude/glm 这类非 OpenAI 家族本就有偏差。
            probe.route = "fallback";
            const count = promptUsage.countChunksApproximate(text, this.deps.chunks, EncodingCache.get("cl100k_base"), probe);
            CounterShared.probeLog(`[nm-tok-js] family=${this.family} chars=${text.length} ms=${Date.now() - t0} route=${probe.route}`);
            return { tokenCount: count, estimated: true };
        } catch (error) {
            CounterShared.probeLog(`[nm-tok-js] family=${this.family} chars=${text.length} ms=${Date.now() - t0} route=${probe.route} thrown=${error instanceof Error ? error.name : "unknown"}`);
            // nm-throw: keep — 探针日志壳的再抛：失败统计后原样上行（取消哨兵沿此穿透，实现不得吞成兜底重算，C3）
            throw error;
        }
    }
}
