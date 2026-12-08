/**
 * heuristic 家族计数器（rn 驱动注册版）：默认 gpt 近似兜底——原生算力优先
 * （cl100k 词表直编码，原生 executor 毫秒级）、编码表建不起来才退 JS cl100k、
 * 最后一级字符折算。口径恒 `estimated:true`：它不是任何模型自身的真分词器，
 * 上层（压缩阈值 0.85 系数、界面 `gpt ≈` 标签）按近似档消费。
 *
 * @module tokenizer-driver-rn/impl/approximation-counter
 */
import { type TokenCountReading, type TokenCounter } from "@novel-master/core/driver/nmtp";
import { createPromptUsage } from "@novel-master/core/factory";

const promptUsage = createPromptUsage();

import type { TokenCounterFactoryDeps } from "@novel-master/core/driver/nmtp";
import { EncodingCache } from "./encoding-cache.js";
import { CounterShared } from "./counter-shared.js";

export class ApproximationCounter implements TokenCounter {
    readonly family = "heuristic" as const;

    constructor(private readonly deps: TokenCounterFactoryDeps) {}

    async countText(text: string): Promise<TokenCountReading> {
        const probe = CounterShared.newProbe();
        const t0 = Date.now();
        try {
            // 兜底家族原生优先（token-count-perf-r2 Part C）：用户自定义 vendor 名解析
            // 落 heuristic 的会话正是「兜底 gpt」体感慢的主力——165K 字符的 JS cl100k
            // 分块重算在 Hermes 上秒级，而原生 cl100k 词表已在包内（暖轮 ~250ms/87K）。
            // 口径与标签**不变**：仍报 estimated:true（对未知家族这依然是近似读数，
            // 压缩阈值 0.85 系数照吃），只是把「算」的动作挪进原生。取消异常原样穿透。
            const nativeCount = await CounterShared.nativeHeuristicCount(text, this.deps.model.sessionId, probe);
            // JS 兜底路径：探针 route 标 fallback（兜底主体收进 core ChunkCount 后，
            // 这个副作用留在调用点）。
            if (nativeCount == null) {
                probe.route = "fallback";
            }
            const count = nativeCount ?? promptUsage.countChunksApproximate(text, this.deps.chunks, EncodingCache.get("cl100k_base"), probe);
            CounterShared.probeLog(`[nm-tok-js] family=heuristic chars=${text.length} ms=${Date.now() - t0} route=${probe.route}`);
            return { tokenCount: count, estimated: true };
        } catch (error) {
            CounterShared.probeLog(`[nm-tok-js] family=heuristic chars=${text.length} ms=${Date.now() - t0} route=${probe.route} thrown=${error instanceof Error ? error.name : "unknown"}`);
            // nm-throw: keep — 探针日志壳的再抛：失败统计后原样上行（取消哨兵沿此穿透，实现不得吞成兜底重算，C3）
            throw error;
        }
    }
}
