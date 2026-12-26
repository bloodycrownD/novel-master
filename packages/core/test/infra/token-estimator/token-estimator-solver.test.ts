/**
 * 求解器单测：空状态解先验、合成真权重收敛、离群判定、协议用量归一（T-TE3 ~ T-TE5、T-RN2 口径）。
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TOKEN_ESTIMATE_BUCKETS, type TokenEstimateRates, type TokenFeatureVector } from "../../../src/api/common/token-estimate/token-feature-buckets.js";
import { MessageUsage } from "../../../src/api/model/message/message-usage.js";
import { TokenEstimatorAccumulator, type TokenEstimatorState } from "../../../src/internal/infra/token-estimator/logic/token-estimator-accumulator.js";
import { TokenEstimatorSolver } from "../../../src/internal/infra/token-estimator/logic/token-estimator-solver.js";

/** 全零特征向量（测试底座）。 */
const features = (partial: Partial<TokenFeatureVector> = {}): TokenFeatureVector => ({ han: 0, latin: 0, digit: 0, hangul: 0, cyrillic: 0, emoji: 0, other: 0, message: 0, image: 0, ...partial });

/** 合成真权重（贴近起点权重，模拟「学过一阵子的模型」）。 */
const TRUE_RATES: TokenEstimateRates = { han: 1.5, latin: 0.6, digit: 1.2, hangul: 0.9, cyrillic: 0.4, emoji: 1.8, other: 0.3, message: 5, image: 1200 };

/** 喂 `rounds` 条按真权重合成的观测：每桶三条纯桶样本（1e4~9e4，数据项远压过 λ=1e6 的先验）+ 随机混合样本补交叉项。 */
function fitToTruth(rounds: number): TokenEstimatorState {
    let state = TokenEstimatorAccumulator.empty();
    for (const scale of [10000, 30000, 90000]) {
        for (const bucket of TOKEN_ESTIMATE_BUCKETS) {
            const x = features({ [bucket]: scale });
            state = TokenEstimatorAccumulator.observe(state, x, TRUE_RATES[bucket] * scale);
        }
    }
    // 固定种子 LCG，保证拟合样本可复现
    let seed = 42;
    for (let n = 27; n < rounds; n++) {
        const partial: Partial<TokenFeatureVector> = {};
        for (const bucket of TOKEN_ESTIMATE_BUCKETS) {
            seed = (seed * 1103515245 + 12345) % 2147483648;
            partial[bucket] = Math.floor((seed / 2147483648) * 30000);
        }
        const x = features(partial);
        const y = TOKEN_ESTIMATE_BUCKETS.reduce((sum, bucket) => sum + TRUE_RATES[bucket] * x[bucket], 0);
        state = TokenEstimatorAccumulator.observe(state, x, y);
    }
    return state;
}

describe("TokenEstimatorSolver.solve", () => {
    it("空累加器与空入参解出起点权重（T-TE3）", () => {
        assert.deepEqual(TokenEstimatorSolver.solve(TokenEstimatorAccumulator.empty()), TokenEstimatorSolver.GPT_START_RATES);
        assert.deepEqual(TokenEstimatorSolver.solve(null), TokenEstimatorSolver.GPT_START_RATES);
        assert.deepEqual(TokenEstimatorSolver.solve(undefined), TokenEstimatorSolver.GPT_START_RATES);
        // 返回副本：改动返回值不污染先验常量
        const rates = TokenEstimatorSolver.solve(null);
        rates.han = 999;
        assert.equal(TokenEstimatorSolver.GPT_START_RATES.han, 0.9369);
    });

    it("喂入已知权重生成的样本后解出的权重逼近真值（T-TE4，相对误差 < 5%）", () => {
        const rates = TokenEstimatorSolver.solve(fitToTruth(40));
        for (const bucket of TOKEN_ESTIMATE_BUCKETS) {
            assert.ok(Math.abs(rates[bucket] - TRUE_RATES[bucket]) / TRUE_RATES[bucket] < 0.05, `${bucket}: 解出 ${rates[bucket]}，真值 ${TRUE_RATES[bucket]}`);
        }
    });

    it("异常样本不把解带偏：离群观测被 isOutlier 识别（写入链据此丢弃，不进累加器）", () => {
        const state = fitToTruth(40);
        const x = features({ han: 500, latin: 300, message: 2 });
        const expected = TOKEN_ESTIMATE_BUCKETS.reduce((sum, bucket) => sum + TRUE_RATES[bucket] * x[bucket], 0);
        // 50 倍于真值预期的观测是网关占位值：判离群
        assert.equal(TokenEstimatorSolver.isOutlier(state, x, expected * 50), true);
        // 与真值一致的观测不离群（不误杀正常样本）
        assert.equal(TokenEstimatorSolver.isOutlier(state, x, expected), false);
    });
});

describe("TokenEstimatorSolver.isOutlier", () => {
    it("比值恰在 [1/4, 4] 内不离群，出界即离群；估算不出正数视为离群", () => {
        const state = TokenEstimatorAccumulator.empty();
        const x = features({ message: 100 });
        assert.equal(TokenEstimatorSolver.isOutlier(state, x, 1600), false);
        assert.equal(TokenEstimatorSolver.isOutlier(state, x, 100), false);
        assert.equal(TokenEstimatorSolver.isOutlier(state, x, 1601), true);
        assert.equal(TokenEstimatorSolver.isOutlier(state, x, 99), true);
        assert.equal(TokenEstimatorSolver.isOutlier(state, features(), 10), true);
    });
});

describe("TokenEstimatorSolver.normalizeInputTokens（T-RN2 口径）", () => {
    it("anthropic 并缓存读与缓存写两列；openai / gemini 只取 prompt", () => {
        const usage = MessageUsage.builder().promptTokens(100).cacheReadTokens(20).cacheCreationTokens(30).build();
        assert.equal(TokenEstimatorSolver.normalizeInputTokens("anthropic", usage), 150);
        assert.equal(TokenEstimatorSolver.normalizeInputTokens("openai", usage), 100);
        assert.equal(TokenEstimatorSolver.normalizeInputTokens("gemini", usage), 100);
        // 未知协议按「prompt 已含缓存」处理
        assert.equal(TokenEstimatorSolver.normalizeInputTokens("", usage), 100);
    });

    it("缺失、非有限、≤0 → null（本次不观测）", () => {
        assert.equal(TokenEstimatorSolver.normalizeInputTokens("openai", MessageUsage.builder().build()), null);
        assert.equal(TokenEstimatorSolver.normalizeInputTokens("openai", MessageUsage.builder().promptTokens(0).build()), null);
        assert.equal(TokenEstimatorSolver.normalizeInputTokens("openai", MessageUsage.builder().promptTokens(-5).build()), null);
        assert.equal(TokenEstimatorSolver.normalizeInputTokens("anthropic", MessageUsage.builder().promptTokens(Number.NaN).build()), null);
    });
});
