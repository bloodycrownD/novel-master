/**
 * 累加器 JSON 编解码单测：往返一致、坏输入回 null、NaN 拒写（T-TE6 口径）。
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { TokenFeatureVector } from "../../../src/api/common/token-estimate/token-feature-buckets.js";
import { AssertionError } from "../../../src/api/common/util/assert.js";
import { TokenEstimatorAccumulator } from "../../../src/internal/infra/token-estimator/logic/token-estimator-accumulator.js";
import { TokenEstimatorJson } from "../../../src/internal/infra/token-estimator/logic/token-estimator-json.js";

/** 全零特征向量（测试底座）。 */
const features = (partial: Partial<TokenFeatureVector> = {}): TokenFeatureVector => ({ han: 0, latin: 0, digit: 0, hangul: 0, cyrillic: 0, emoji: 0, other: 0, message: 0, image: 0, ...partial });

describe("TokenEstimatorJson", () => {
    it("serialize → parse 往返一致（含 fingerprint 与观测数据）", () => {
        let state = TokenEstimatorAccumulator.empty("vendor:claude|anthropic");
        state = TokenEstimatorAccumulator.observe(state, features({ han: 100, latin: 50, message: 2 }), 300);
        state = TokenEstimatorAccumulator.observe(state, features({ emoji: 7, image: 1 }), 200);
        assert.deepEqual(TokenEstimatorJson.parse(TokenEstimatorJson.serialize(state)), state);
    });

    it("坏输入回 null：非 JSON 文本、标量、坏结构、版本不符、NaN", () => {
        assert.equal(TokenEstimatorJson.parse("not json"), null);
        assert.equal(TokenEstimatorJson.parse("42"), null);
        assert.equal(TokenEstimatorJson.parse("null"), null);
        assert.equal(TokenEstimatorJson.parse(42), null);
        assert.equal(TokenEstimatorJson.parse({}), null);
        const badVersion = TokenEstimatorJson.serialize(TokenEstimatorAccumulator.empty()).replace("\"schemaVersion\":1", "\"schemaVersion\":2");
        assert.equal(TokenEstimatorJson.parse(badVersion), null);
        const nanState = { ...TokenEstimatorAccumulator.empty(), g: TokenEstimatorAccumulator.empty().g.map((v) => (v === 0 ? Number.NaN : v)) };
        assert.equal(TokenEstimatorJson.parse(nanState), null);
    });

    it("serialize 拒写含 NaN 的状态（不变量破坏 → AssertionError）", () => {
        const state = TokenEstimatorAccumulator.empty();
        state.g[0] = Number.NaN;
        assert.throws(() => TokenEstimatorJson.serialize(state), AssertionError);
    });
});
