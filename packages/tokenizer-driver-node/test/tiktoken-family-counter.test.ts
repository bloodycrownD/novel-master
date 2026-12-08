import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { encoding_for_model, get_encoding } from "tiktoken";
import { CHARACTERS_PER_TOKEN_RATIO, TokenizerFamilyResolver } from "@novel-master/core/driver/nmtp";
import { OpenAiStyleMessageCount } from "../../core/dist/internal/domain/component/tokenizer/count-openai-style-message.js";
import { EncodingCache } from "../src/impl/encoding-cache.js";
import { TiktokenFamilyCounter } from "../src/impl/tiktoken-family-counter.js";
import type { TokenCounterFactoryDeps } from "@novel-master/core/driver/nmtp";

/** 构造一次 forFamily 的最小 deps（vendorModelId 按需覆盖；L2 端口单测不注入）。 */
function counterDeps(vendorModelId: string, tokenizerOverride: "auto" | "tiktoken" = "auto"): TokenCounterFactoryDeps {
    return { model: { vendorModelId, tokenizerOverride } };
}

describe("TiktokenFamilyCounter（family=tiktoken 新契约）", () => {
    it("T1: 短串读数 = OpenAI 包装 overhead + 表读数（无分块时与整串口径逐值一致）", async () => {
        const counter = new TiktokenFamilyCounter(counterDeps("openai/gpt-4o"));
        const enc = encoding_for_model("gpt-4o");
        // 无标点短串整体 ≤64 字符：content 增量计数单段，读数 = overhead(空串 wrap)
        // + 全量 encode——manager 编排把序列化好的整串喂进来，包装 overhead 是
        // tiktoken 计数口径的一部分（旧驱动 tiktoken 分支同款公式）。
        const expected = (text: string) => OpenAiStyleMessageCount.count(enc, [OpenAiStyleMessageCount.wrapSerializedPromptAsSystemMessage("")], "gpt-4o") + enc.encode(text).length;
        assert.equal((await counter.countText("hello")).tokenCount, expected("hello"));
        assert.equal((await counter.countText("你好")).tokenCount, expected("你好"));
        assert.equal((await counter.countText("hello")).estimated, false);
    });

    it("T2: 读数高于字符折算（真分词器口径，非 3.35 折算）", async () => {
        const counter = new TiktokenFamilyCounter(counterDeps("openai/gpt-4o"));
        const sample = "The quick brown fox jumps over the lazy dog.";
        const reading = await counter.countText(sample);
        assert.notEqual(reading.tokenCount, Math.ceil(sample.length / CHARACTERS_PER_TOKEN_RATIO));
    });

    it("cr-tok-1: gpt 系 auto ⇒ estimated:false；非 gpt 强制 tiktoken ⇒ estimated:true", async () => {
        const gpt = new TiktokenFamilyCounter(counterDeps("openai/gpt-4o"));
        assert.equal((await gpt.countText("hello")).estimated, false, "gpt 系 auto 解析即 tiktoken 家族，读数是真精确档");
        // glm 在 auto 下解析为 glm 家族（web 资产），tiktoken 身份只能来自 override
        // 强制——该档是 cl100k 近似，必须如实标 estimated。
        const forced = new TiktokenFamilyCounter(counterDeps("zai/glm-4.6", "tiktoken"));
        assert.equal(TokenizerFamilyResolver.resolve("zai/glm-4.6", "auto"), "glm", "夹具自检：glm auto 下不是 tiktoken 家族");
        assert.equal((await forced.countText("hello")).estimated, true, "强制档是 cl100k 对 glm 的近似，必须如实标 estimated");
    });

    it("编码表建不起来（两级降级）⇒ 第一级 cl100k 近似 estimated:true；第二级才字符折算", async () => {
        const text = "他把伞收了，窗外的雨顺着玻璃往下淌。";
        // 第一级：只让 gpt-4o 的 o200k 表构造失败，cl100k 仍可用——读数退到默认
        // cl100k 近似（不是字符折算），estimated 如实标真。
        EncodingCache.__setFactoryForTests((encodingName) => {
            if (encodingName === "o200k_base") {
                throw new Error("boom: o200k table unavailable");
            }
            return get_encoding(encodingName as "cl100k_base");
        });
        try {
            const counter = new TiktokenFamilyCounter(counterDeps("openai/gpt-4o"));
            const reading = await counter.countText(text);
            assert.equal(reading.estimated, true, "编码表建不起来的降级读数必须如实标 estimated");
            assert.equal(reading.tokenCount, EncodingCache.countText(text));
            assert.notEqual(reading.tokenCount, Math.ceil(text.length / CHARACTERS_PER_TOKEN_RATIO));
        } finally {
            EncodingCache.__setFactoryForTests(null);
            EncodingCache.clearForTests();
        }
        // 第二级：连 cl100k 表都建不起来（环境级故障）→ 字符折算，别无选择。
        EncodingCache.__setFactoryForTests(() => {
            throw new Error("boom: encoding table unavailable");
        });
        try {
            const counter = new TiktokenFamilyCounter(counterDeps("openai/gpt-4o"));
            const reading = await counter.countText(text);
            assert.equal(reading.estimated, true);
            assert.equal(reading.tokenCount, Math.ceil(text.length / CHARACTERS_PER_TOKEN_RATIO));
        } finally {
            EncodingCache.__setFactoryForTests(null);
            EncodingCache.clearForTests();
        }
    });
});
