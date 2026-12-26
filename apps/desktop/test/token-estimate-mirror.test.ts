/**
 * T-DS5：桌面渲染层镜像估算件与 core 对同一输入结果逐字相同。
 *
 * `shared/logic/token-estimate.ts` 是 core `TokenFeatureBuckets`
 * （countText / estimateRaw / estimateTokens）的 X1 镜像（renderer 不能 import
 * core）；两边实现必须同名同义。语料覆盖各 Unicode 区段：中英混排、数字、
 * 韩文、西里尔、表情（含 ZWJ 序列 / 国旗 / 肤色修饰 / 相邻表情）、假名、
 * 未入桶文字（other 按 UTF-8 字节）、空白、代理对、空串，以及权重下限截 0
 * 与 max(1, round) 语义。
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TOKEN_ESTIMATE_BUCKETS, TokenFeatureBuckets, type TokenEstimateRates } from "@novel-master/core/common";
import { estimateRaw, estimateTokens } from "../shared/logic/token-estimate.js";

/** 镜像件应认识的九桶（顺序与 core TOKEN_ESTIMATE_BUCKETS 一致，键集断言用）。 */
const MIRROR_BUCKETS = ["han", "latin", "digit", "hangul", "cyrillic", "emoji", "other", "message", "image"] as const;

/** 语料：每个条目是一段「两边必须给出同一计数」的文本。 */
const CORPUS: readonly string[] = [
    "",
    "hello world",
    "他把伞收了，窗外的雨顺着玻璃往下淌，街灯在水洼里碎成一片橙。",
    "mixed 中文 with English 123 and 45.67%",
    "한국어 텍스트와 한자 漢字 혼합",
    "Привет мир, это кириллица",
    "カタカナ ひらがな まじり",
    "emoji: 👍 🎉 single",
    "ZWJ family: 👨‍👩‍👧‍👦 one cluster",
    "flag: 🇨🇳 🇯🇵 regional indicators",
    "skin tone: 👍🏻 👍🏿 modifiers",
    "adjacent: 👍🎉 not a cluster",
    "tabs\nand  spaces\r\nkept out",
    "surrogate pair: 𝕏 𝕊 math symbols",
    "unbucketed: ༄༃ཎ Tibetan & ᚠᚢᚦ runic bytes",
    "punct !@#$%^&*()_+-=[]{}|;':\",./<>?`~",
    "a".repeat(1000),
    "汉".repeat(500) + "latin tail 42",
];

/** 全一权重：每桶 1，验证「计数 × 权重」逐字一致。 */
const ONES: TokenEstimateRates = { han: 1, latin: 1, digit: 1, hangul: 1, cyrillic: 1, emoji: 1, other: 1, message: 1, image: 1 };

/** 一组非平凡权重（含 0 与小数，量级对齐 gpt 起点）。 */
const WEIGHTED: TokenEstimateRates = { han: 0.9369, latin: 0.2272, digit: 0.8867, hangul: 0.7902, cyrillic: 0.2831, emoji: 2.2016, other: 0.1561, message: 4, image: 1000 };

/** 含负权重的病态权重：估算时权重下限截到 0（更多文本绝不估出更少 token）。 */
const NEGATIVE: TokenEstimateRates = { han: -3, latin: 0.5, digit: 0, hangul: 1, cyrillic: 1, emoji: 1, other: 1, message: 1, image: 1 };

describe("T-DS5: token-estimate 镜像与 core 同名同义", () => {
    it("桶集合与顺序同源（九桶名字面量一致）", () => {
        assert.deepEqual([...MIRROR_BUCKETS], [...TOKEN_ESTIMATE_BUCKETS]);
    });

    it("estimateRaw：语料全量对拍（全一权重与加权两组）", () => {
        for (const text of CORPUS) {
            assert.equal(estimateRaw(text, ONES), TokenFeatureBuckets.estimateRaw(text, ONES), `estimateRaw(全一) 漂移：${truncate(text)}`);
            assert.equal(estimateRaw(text, WEIGHTED), TokenFeatureBuckets.estimateRaw(text, WEIGHTED), `estimateRaw(加权) 漂移：${truncate(text)}`);
            assert.equal(estimateRaw(text, NEGATIVE), TokenFeatureBuckets.estimateRaw(text, NEGATIVE), `estimateRaw(负权重截 0) 漂移：${truncate(text)}`);
        }
    });

    it("estimateTokens：max(1, round) 语义逐字一致", () => {
        for (const text of CORPUS) {
            assert.equal(estimateTokens(text, WEIGHTED), TokenFeatureBuckets.estimateTokens(text, WEIGHTED), `estimateTokens 漂移：${truncate(text)}`);
        }
        // 空串 raw=0 ⇒ max(1, 0) = 1；负 raw（负权重）同样抬到 1。
        assert.equal(estimateTokens("", WEIGHTED), 1);
        assert.equal(estimateTokens("汉", NEGATIVE), 1);
    });
});

/** 报错信息用截断，避免整段语料刷屏。 */
function truncate(text: string): string {
    return text.length > 24 ? `${text.slice(0, 24)}…` : text;
}
