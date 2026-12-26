/**
 * 累加器单测：空状态、叠加与遗忘、结构校验。
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TOKEN_ESTIMATE_BUCKETS, type TokenFeatureVector } from "../../../src/api/common/token-estimate/token-feature-buckets.js";
import { TokenEstimatorAccumulator } from "../../../src/internal/infra/token-estimator/logic/token-estimator-accumulator.js";
import { TokenEstimatorSolver } from "../../../src/internal/infra/token-estimator/logic/token-estimator-solver.js";

/** 全零特征向量（测试底座）。 */
const features = (partial: Partial<TokenFeatureVector> = {}): TokenFeatureVector => ({ han: 0, latin: 0, digit: 0, hangul: 0, cyrillic: 0, emoji: 0, other: 0, message: 0, image: 0, ...partial });

describe("TokenEstimatorAccumulator", () => {
    it("empty：全零矩阵、零观测，fingerprint 缺省空串", () => {
        const state = TokenEstimatorAccumulator.empty();
        assert.equal(state.schemaVersion, 1);
        assert.equal(state.fingerprint, "");
        assert.equal(state.observations, 0);
        assert.equal(state.a.length, TOKEN_ESTIMATE_BUCKETS.length);
        assert.ok(state.a.every((row) => row.length === TOKEN_ESTIMATE_BUCKETS.length && row.every((v) => v === 0)));
        assert.ok(state.g.every((v) => v === 0));
        assert.equal(TokenEstimatorAccumulator.empty("vendor:m|anthropic").fingerprint, "vendor:m|anthropic");
    });

    it("observe：纯函数叠加 x·xᵀ 与 x·y，入参不被修改", () => {
        const before = TokenEstimatorAccumulator.empty();
        const after = TokenEstimatorAccumulator.observe(before, features({ han: 5, latin: 3 }), 10);
        assert.notEqual(before, after);
        assert.equal(before.observations, 0);
        assert.equal(before.a[0]![0], 0);
        assert.equal(after.observations, 1);
        assert.equal(after.a[0]![0], 25);
        assert.equal(after.a[0]![1], 15);
        assert.equal(after.g[0], 50);
        assert.equal(after.g[1], 30);
    });

    it("observe：非正 token 原样返回（零样本不白白衰减数据）", () => {
        const state = TokenEstimatorAccumulator.observe(TokenEstimatorAccumulator.empty(), features({ han: 5 }), 10);
        assert.equal(TokenEstimatorAccumulator.observe(state, features({ han: 5 }), 0), state);
        assert.equal(TokenEstimatorAccumulator.observe(state, features({ han: 5 }), -3), state);
        assert.equal(state.observations, 1);
    });

    it("遗忘：重复观测按 0.97 衰减既有数据，几何和精确可推（T-TE5）", () => {
        let state = TokenEstimatorAccumulator.empty();
        const x = features({ han: 1000 });
        for (let n = 0; n < 20; n++) { state = TokenEstimatorAccumulator.observe(state, x, 1500); }
        assert.equal(state.observations, 20);
        // 第 1 条被衰减 19 次、最后 1 条不衰减：A = 1e6 × Σ_{k=0..19} 0.97^k
        const gammaSum = (1 - 0.97 ** 20) / 0.03;
        assert.ok(Math.abs(state.a[0]![0] - gammaSum * 1e6) < 1e-6 * gammaSum * 1e6, `A = ${state.a[0]![0]}，期望 ${gammaSum * 1e6}`);
        // 衰减后数据项（≈2.3e7）仍压过先验（λ=1e6）：解逼近 1.5 而不是被拉回起点
        const rates = TokenEstimatorSolver.solve(state);
        assert.ok(Math.abs(rates.han - 1.5) / 1.5 < 0.05, `解出 ${rates.han}，期望 1.5`);
    });

    it("isValid：合法状态通过，坏结构 / NaN / 版本不符判假", () => {
        assert.equal(TokenEstimatorAccumulator.isValid(TokenEstimatorAccumulator.empty("fp")), true);
        assert.equal(TokenEstimatorAccumulator.isValid(null), false);
        assert.equal(TokenEstimatorAccumulator.isValid(42), false);
        assert.equal(TokenEstimatorAccumulator.isValid({}), false);
        assert.equal(TokenEstimatorAccumulator.isValid({ ...TokenEstimatorAccumulator.empty(), schemaVersion: 2 }), false);
        assert.equal(TokenEstimatorAccumulator.isValid({ ...TokenEstimatorAccumulator.empty(), observations: -1 }), false);
        assert.equal(TokenEstimatorAccumulator.isValid({ ...TokenEstimatorAccumulator.empty(), observations: 1.5 }), false);
        const nanState = TokenEstimatorAccumulator.empty();
        nanState.g[0] = Number.NaN;
        assert.equal(TokenEstimatorAccumulator.isValid(nanState), false);
        const infState = TokenEstimatorAccumulator.empty();
        infState.a[0]![0] = Number.POSITIVE_INFINITY;
        assert.equal(TokenEstimatorAccumulator.isValid(infState), false);
        const shortState = TokenEstimatorAccumulator.empty();
        shortState.a.pop();
        assert.equal(TokenEstimatorAccumulator.isValid(shortState), false);
    });
});
