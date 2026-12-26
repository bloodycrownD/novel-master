/**
 * 九桶分类、特征提取与无状态估算单测（T-TE1、T-TE2 口径）。
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Result } from "../../../src/api/common/errors/result.js";
import { TOKEN_ESTIMATE_BUCKETS, TokenFeatureBuckets, type TokenEstimateRates, type TokenFeatureVector } from "../../../src/api/common/token-estimate/token-feature-buckets.js";
import { TextBlock, ThinkingBlock, ToolResultBlock, ToolUseBlock } from "../../../src/api/model/message/content-block.js";
import { NovelMasterChatMessage } from "../../../src/api/model/message/message.js";

/** 全零特征向量（测试底座）。 */
const features = (partial: Partial<TokenFeatureVector> = {}): TokenFeatureVector => ({ han: 0, latin: 0, digit: 0, hangul: 0, cyrillic: 0, emoji: 0, other: 0, message: 0, image: 0, ...partial });

describe("TokenFeatureBuckets.countText 九桶分类（T-TE1）", () => {
    it("各类字符入桶：中/英/数字/韩文/西里尔/假名，其余按 UTF-8 字节", () => {
        assert.deepEqual(TokenFeatureBuckets.countText("你好"), features({ han: 2 }));
        assert.deepEqual(TokenFeatureBuckets.countText("abc"), features({ latin: 3 }));
        assert.deepEqual(TokenFeatureBuckets.countText("123"), features({ digit: 3 }));
        assert.deepEqual(TokenFeatureBuckets.countText("한글"), features({ hangul: 2 }));
        assert.deepEqual(TokenFeatureBuckets.countText("привет"), features({ cyrillic: 6 }));
        // 假名按拍板进 han
        assert.deepEqual(TokenFeatureBuckets.countText("かなカ"), features({ han: 3 }));
        // 希腊字母 U+03B1 未入桶 → other 按 UTF-8 字节计（2 字节）
        assert.deepEqual(TokenFeatureBuckets.countText("α"), features({ other: 2 }));
        // CJK 扩展 B（代理对码点）进 han 而不是 other
        assert.deepEqual(TokenFeatureBuckets.countText("𠀀"), features({ han: 1 }));
        // 空白不计数
        assert.deepEqual(TokenFeatureBuckets.countText("a b\tc\nd "), features({ latin: 4 }));
        assert.deepEqual(TokenFeatureBuckets.countText(""), features());
    });

    it("多码点表情整簇只算一个：代理对、ZWJ 家庭、国旗、肤色修饰", () => {
        assert.deepEqual(TokenFeatureBuckets.countText("😀"), features({ emoji: 1 }));
        assert.deepEqual(TokenFeatureBuckets.countText("👨‍👩‍👧"), features({ emoji: 1 }));
        assert.deepEqual(TokenFeatureBuckets.countText("🇺🇸"), features({ emoji: 1 }));
        assert.deepEqual(TokenFeatureBuckets.countText("👍🏽"), features({ emoji: 1 }));
        // 表情簇结束后的普通文字不被吞掉
        assert.deepEqual(TokenFeatureBuckets.countText("😀ok"), features({ emoji: 1, latin: 2 }));
    });
});

describe("TokenFeatureBuckets 特征提取（T-TE2）", () => {
    it("requestView 把 system / 消息 / 工具定义都算进特征", () => {
        const message = NovelMasterChatMessage.builder().role("user").content([new TextBlock("abc")]).build();
        const view = TokenFeatureBuckets.requestView({ system: "你好", history: [message, message], tools: [{ name: "ab", description: "cd", inputSchema: {} }] });
        // system「你好」→ han 2；两条消息「abc」×2 → latin 6；工具 `ab cd {}` 序列化 → latin 6（拼接空格不计数）
        assert.deepEqual(TokenFeatureBuckets.extractFeatures(view), features({ han: 2, latin: 12, message: 2 }));
    });

    it("消息各内容块与图片附件都计入：text / thinking / tool_use input / tool_result / image", () => {
        const message = NovelMasterChatMessage.builder().role("assistant")
            .content([
                new TextBlock("hi"),
                new ThinkingBlock("ok"),
                new ToolUseBlock("t1", "grep", { q: 1 }),
                new ToolResultBlock("t1", "grep", Result.ok("done")),
            ])
            .attachments([
                { name: "a.png", source: "attach", type: "image", content: null },
                { name: "b.png", source: "attach", type: "image", content: null },
                { name: "c.txt", source: "attach", type: "text", content: "x" },
            ])
            .build();
        const view = TokenFeatureBuckets.requestView({ history: [message] });
        // text「hi」2 + thinking「ok」2 + tool_use input `{"q":1}`（latin 6 + digit 1）+ tool_result「done」4
        assert.deepEqual(TokenFeatureBuckets.extractFeatures(view), features({ latin: 14, digit: 1, message: 1, image: 2 }));
    });

    it("空请求全零；system 缺省与空历史不炸", () => {
        assert.deepEqual(TokenFeatureBuckets.extractFeatures(TokenFeatureBuckets.requestView({ history: [] })), features());
        assert.deepEqual(TokenFeatureBuckets.extractFeatures({ messages: [] }), features());
    });
});

describe("TokenFeatureBuckets 无状态估算", () => {
    const rates: TokenEstimateRates = { han: 1, latin: 0.5, digit: 2, hangul: 1, cyrillic: 1, emoji: 3, other: 1, message: 4, image: 100 };

    it("estimateRaw 不取整不设下限；estimateTokens max(1, round)", () => {
        assert.equal(TokenFeatureBuckets.estimateRaw("你好a", rates), 2.5);
        assert.equal(TokenFeatureBuckets.estimateTokens("你好a", rates), 3);
        assert.equal(TokenFeatureBuckets.estimateTokens("", rates), 1);
    });

    it("负权重截 0：病态拟合的权重不能让更多文本估出更少 token", () => {
        const negative: TokenEstimateRates = { ...rates, han: -1, latin: -2 };
        assert.equal(TokenFeatureBuckets.estimateRaw("你好a", negative), 0);
    });

    it("桶顺序表固定（累加器矩阵行列序依赖它）", () => {
        assert.deepEqual([...TOKEN_ESTIMATE_BUCKETS], ["han", "latin", "digit", "hangul", "cyrillic", "emoji", "other", "message", "image"]);
    });
});
