/**
 * 拟合求解层：岭回归求解、起点权重、协议用量归一、离群判定。
 *
 * 累加器只存数据（A = Σ x·xᵀ、g = Σ x·y），岭先验（λI + λ·prior）在 solve
 * 时才注入——先验不进存储，遗忘只衰减数据，先验永远不会被磨掉，之后可调。
 * 解九元方程组用带主元选元的高斯-约当消元；加 λ 后矩阵正定，奇异列解保持 0。
 *
 * @module internal/infra/token-estimator/logic/token-estimator-solver
 */

import { TOKEN_ESTIMATE_BUCKETS, TokenFeatureBuckets, type TokenEstimateRates, type TokenFeatureVector } from "@/api/common/token-estimate/token-feature-buckets.js";
import type { MessageUsage } from "@/api/model/message/message-usage.js";
import type { TokenEstimatorState } from "./token-estimator-accumulator.js";

const BUCKET_COUNT = TOKEN_ESTIMATE_BUCKETS.length;

/** 消元主元阈值：绝对值低于它视为奇异列，该未知数解保持 0。 */
const PIVOT_EPSILON = 1e-12;

/** 起点权重（token-calibrator 的 gpt 条目，另补 `message` / `image` 两桶）：所有模型的先验与零样本兜底。 */
const GPT_START_RATES: TokenEstimateRates = { han: 0.9369, latin: 0.2272, digit: 0.8867, hangul: 0.7902, cyrillic: 0.2831, emoji: 2.2016, other: 0.1561, message: 4, image: 1000 };

export const TokenEstimatorSolver = {
    GPT_START_RATES,
    /** 指数遗忘因子：0.97 ≈ 跟踪最近约 30 轮观测。 */
    OBSERVE_FORGETTING: 0.97,
    /** 岭正则力度：约一轮千字符量级的样本才能把某桶权重拉离先验。 */
    PRIOR_STRENGTH: 1_000_000,
    /** 离群带宽：观测值与当前估算之比不在 [1/RATIO, RATIO] 内即丢弃。 */
    OUTLIER_RATIO: 4,

    /**
   * 累加器 → 当前权重：`rates = solve(A + λI, g + λ·prior)`。空或无效入参
   * 直接回起点权重；零观测的空累加器经数学自动解出先验（零矩阵 + λI 对
   * 零向量 + λ·prior）。
   */
    solve(state: TokenEstimatorState | null | undefined): TokenEstimateRates {
        if (state != null) {
            const a = state.a.map((row) => row.slice());
            const g = state.g.slice();
            for (let j = 0; j < BUCKET_COUNT; j++) {
                a[j]![j]! += TokenEstimatorSolver.PRIOR_STRENGTH;
                g[j]! += TokenEstimatorSolver.PRIOR_STRENGTH * TokenEstimatorSolver.GPT_START_RATES[TOKEN_ESTIMATE_BUCKETS[j]!];
            }
            const m = a.map((row, i) => [...row, g[i]!]);
            for (let col = 0; col < BUCKET_COUNT; col++) {
                let pivot = col;
                for (let r = col + 1; r < BUCKET_COUNT; r++) {
                    if (Math.abs(m[r]![col]!) > Math.abs(m[pivot]![col]!)) { pivot = r; }
                }
                if (Math.abs(m[pivot]![col]!) >= PIVOT_EPSILON) {
                    [m[col], m[pivot]] = [m[pivot], m[col]];
                    const diag = m[col]![col]!;
                    for (let r = 0; r < BUCKET_COUNT; r++) {
                        if (r !== col) {
                            const factor = m[r]![col]! / diag;
                            if (factor !== 0) {
                                for (let c = col; c <= BUCKET_COUNT; c++) { m[r]![c]! -= factor * m[col]![c]!; }
                            }
                        }
                    }
                }
            }
            const rates = {} as TokenEstimateRates;
            for (let j = 0; j < BUCKET_COUNT; j++) {
                const diag = m[j]![j]!;
                if (Math.abs(diag) < PIVOT_EPSILON) { rates[TOKEN_ESTIMATE_BUCKETS[j]!] = 0; }
                else { rates[TOKEN_ESTIMATE_BUCKETS[j]!] = m[j]![BUCKET_COUNT]! / diag; }
            }
            return rates;
        }
        return { ...GPT_START_RATES };
    },

    /**
   * 协议用量 → 归一输入 token：anthropic 的 promptTokens 不含缓存读写，两个
   * 缓存列并进输入侧；其余协议 promptTokens 已含缓存读。缺失、非有限、≤0
   * → null（本次不观测）。
   */
    normalizeInputTokens(protocol: string, usage: MessageUsage): number | null {
        const prompt = usage.promptTokens;
        const cached = protocol === "anthropic" ? (usage.cacheReadTokens ?? 0) + (usage.cacheCreationTokens ?? 0) : 0;
        const total = prompt != null && Number.isFinite(prompt) && Number.isFinite(cached) ? prompt + cached : null;
        return total != null && total > 0 ? total : null;
    },

    /**
   * 离群判定：观测值与当前权重估算之比不在 [1/4, 4] 内为离群（网关返回占位
   * 0 或异常大值时丢弃，不污染矩阵）；估算不出正数同样视为离群。
   */
    // nm-style: keep-public — 拟合状态不变量：离群带宽（[1/RATIO, RATIO]，估算不出正数视为离群）是累加器防污染的唯一守门，与 solve 共享 OUTLIER_RATIO；内联进 observe 会把带宽规则埋进 IO 编排。
    isOutlier(state: TokenEstimatorState, features: TokenFeatureVector, inputTokens: number): boolean {
        const rates = TokenEstimatorSolver.solve(state);
        const estimated = TokenFeatureBuckets.estimateFeatures(features, rates);
        const ratio = inputTokens / estimated;
        return !Number.isFinite(ratio) || ratio < 1 / TokenEstimatorSolver.OUTLIER_RATIO || ratio > TokenEstimatorSolver.OUTLIER_RATIO;
    },
} as const;
