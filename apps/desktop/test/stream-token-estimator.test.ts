/**
 * desktop 实时 token 估算器绑定（stream-metrics-native ②，改九桶权重口径）。
 *
 * encode = `estimateRaw`（九桶特征 × 权重，`@shared/logic/token-estimate`
 * 镜像件）；权重由调用方传入、本层不定——主进程随统计响应下发
 * （`PromptChatTokenStatsResponse.rates`）。`estimateRaw` 是纯计算，不再有
 * 「编码表构造失败回退启发式」的分支；js-tiktoken 与编码表随旧路线退役
 * （配套的 `js-tiktoken-hook.mjs` 已随模块删除）。
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createDesktopStreamTokenEstimator } from "@/hooks/stream-token-estimator";
import type { TokenEstimateBucket, TokenEstimateRates } from "@shared/logic/token-estimate";

/** 测试权重：只有指定桶有权重 n，其余为 0（计数按桶区分来源）。 */
function ratesFor(bucket: TokenEstimateBucket, n: number): TokenEstimateRates {
    const rates: TokenEstimateRates = { han: 0, latin: 0, digit: 0, hangul: 0, cyrillic: 0, emoji: 0, other: 0, message: 0, image: 0 };
    rates[bucket] = n;
    return rates;
}

describe("desktop 实时 token 估算器绑定（九桶权重）", () => {
    it("建得出来：han 权重 1 时 push('你好世界') → tokens === 4", () => {
        const counter = createDesktopStreamTokenEstimator(ratesFor("han", 1));
        counter.push("你好世界");
        assert.equal(counter.tokens, 4);
    });

    it("latin 桶按权重计数：push('hello world') → 10（空白不计数）", () => {
        const counter = createDesktopStreamTokenEstimator(ratesFor("latin", 1));
        counter.push("hello world");
        assert.equal(counter.tokens, 10);
    });

    it("小数权重累加加权和：han=0.9 时三个汉字 → 2.7（不取整、不下限）", () => {
        const counter = createDesktopStreamTokenEstimator(ratesFor("han", 0.9));
        counter.push("字字字");
        assert.equal(counter.tokens, 2.7);
    });

    it("两次调用返回独立实例：a.push 不影响 b", () => {
        const a = createDesktopStreamTokenEstimator(ratesFor("latin", 1));
        const b = createDesktopStreamTokenEstimator(ratesFor("latin", 1));
        assert.notEqual(a, b);
        a.push("hello world");
        assert.equal(a.tokens, 10);
        assert.equal(b.tokens, 0);
    });

    it("reset() 后归零", () => {
        const counter = createDesktopStreamTokenEstimator(ratesFor("han", 1));
        counter.push("你好世界");
        assert.equal(counter.tokens, 4);
        counter.reset();
        assert.equal(counter.tokens, 0);
    });
});
