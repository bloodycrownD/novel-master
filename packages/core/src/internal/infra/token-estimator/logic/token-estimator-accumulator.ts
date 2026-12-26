/**
 * 在线拟合累加器：只存数据的岭回归数据层（A = Σ x·xᵀ、g = Σ x·y、观测次数、
 * 指纹、结构版本）。持久化形态就是本结构序列化成 JSON 存模型列；先验不在
 * 存储里，solve 时注入，遗忘只衰减数据。
 *
 * @module internal/infra/token-estimator/logic/token-estimator-accumulator
 */

import { TOKEN_ESTIMATE_BUCKETS, type TokenFeatureVector } from "@/api/common/token-estimate/token-feature-buckets.js";
import { Guards } from "@/api/common/util/guards.js";
import { TokenEstimatorSolver } from "./token-estimator-solver.js";

const BUCKET_COUNT = TOKEN_ESTIMATE_BUCKETS.length;

/** 累加器持久化形状：`a` 是桶数 × 桶数对称矩阵、`g` 是桶数维向量。 */
export interface TokenEstimatorState { schemaVersion: 1; fingerprint: string; a: number[][]; g: number[]; observations: number }

export const TokenEstimatorAccumulator = {
    /** 空累加器（全零矩阵、零观测）；`fingerprint` 缺省空串。 */
    empty: (fingerprint = ""): TokenEstimatorState => ({
        schemaVersion: 1,
        fingerprint,
        a: Array.from({ length: BUCKET_COUNT }, () => new Array<number>(BUCKET_COUNT).fill(0)),
        g: new Array<number>(BUCKET_COUNT).fill(0),
        observations: 0,
    }),

    /**
   * 叠加一次观测，返回新状态（纯函数，入参不动）：先按遗忘因子衰减既有
   * 数据，再叠 `x·xᵀ` 与 `x·y`。非正 token 原样返回——零样本不该白白衰减。
   */
    observe: (state: TokenEstimatorState, features: TokenFeatureVector, inputTokens: number): TokenEstimatorState => {
        if (inputTokens > 0) {
            const gamma = TokenEstimatorSolver.OBSERVE_FORGETTING;
            const a = state.a.map((row) => row.map((value) => value * gamma));
            const g = state.g.map((value) => value * gamma);
            for (let i = 0; i < BUCKET_COUNT; i++) {
                const x = features[TOKEN_ESTIMATE_BUCKETS[i]!];
                for (let j = 0; j < BUCKET_COUNT; j++) { a[i]![j]! += x * features[TOKEN_ESTIMATE_BUCKETS[j]!]; }
                g[i]! += x * inputTokens;
            }
            return { schemaVersion: 1, fingerprint: state.fingerprint, a, g, observations: state.observations + 1 };
        }
        return state;
    },

    /** 结构校验：版本、指纹、观测次数与 `a` / `g` 的形状与有限性。坏数据（损坏、NaN）一律判假。 */
    isValid: (value: unknown): value is TokenEstimatorState =>
        Guards.isRecord(value) && value.schemaVersion === 1 && typeof value.fingerprint === "string"
        && typeof value.observations === "number" && Number.isInteger(value.observations) && value.observations >= 0
        && Array.isArray(value.a) && value.a.length === BUCKET_COUNT
        && value.a.every((row) => Array.isArray(row) && row.length === BUCKET_COUNT && row.every(Number.isFinite))
        && Array.isArray(value.g) && value.g.length === BUCKET_COUNT && value.g.every(Number.isFinite),
} as const;
