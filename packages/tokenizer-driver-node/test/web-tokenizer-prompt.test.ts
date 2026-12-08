/**
 * Web tokenizer 消息计数件（自 core 下搬）：Claude 风格提示词串的拼装格式与
 * 计数口径。用例随实现一起从 core `count-openai-style-message.test.ts` 搬来；
 * 拼装已内联进 count，格式用例经捕获式 encode 观测转换后的整串。
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { encoding_for_model } from "tiktoken";

import { type ChatTokenMessage } from "@novel-master/core/model/tokenizer";

import { WebTokenizerPrompt } from "../src/impl/web-tokenizer-prompt.js";

/** 捕获式 encode：记录 count 实际喂进来的转换串，返回其长度（不消耗真词表）。 */
function captureConverted(messages: readonly ChatTokenMessage[]): { count: number; converted: string } {
    let converted = "";
    const count = WebTokenizerPrompt.count((text) => {
        converted = text;
        return { length: text.length };
    }, messages);
    return { count, converted };
}

describe("WebTokenizerPrompt（web tokenizer 消息计数）", () => {
    it("Claude 风格转换格式逐段正确", () => {
        const messages: readonly ChatTokenMessage[] = [
            { role: "System", content: "sys preamble" },
            { role: "user", content: "hi there" },
            { role: "human", content: "also human" },
            { role: "assistant", content: "answer here" },
            { role: "tool", content: "raw payload" },
        ];

        // 逐段钉死转换格式：system 裸拼、user/human → Human、assistant → Assistant、
        // 未知 role 原样保留；计数 = 转换串长度。
        const expected = [
            "sys preamble",
            "\n\nHuman: hi there",
            "\n\nHuman: also human",
            "\n\nAssistant: answer here",
            "\n\ntool: raw payload",
        ].join("");
        const { count, converted } = captureConverted(messages);
        assert.equal(converted, expected);
        assert.equal(count, expected.length);
    });

    it("无 Assistant 时补尾部引导词", () => {
        const messages: readonly ChatTokenMessage[] = [
            { role: "system", content: "only sys" },
            { role: "user", content: "question" },
        ];
        assert.equal(captureConverted(messages).converted, "only sys\n\nHuman: question\n\nAssistant:");
    });

    it("计数 = 真词表 encode(转换串).length（ST countWebTokenizerTokens 口径端到端）", () => {
        const o200k = encoding_for_model("gpt-4o");
        const messages: readonly ChatTokenMessage[] = [
            { role: "system", content: "他把伞收了。" },
            { role: "user", content: "讲个故事" },
        ];
        // 端到端对拍：真词表下 count 与「手工拼串再 encode」同值——锁住「拼串 →
        // 整串 encode → 取长度」这条链没有被多包一层或多算一遍。
        const manual = o200k.encode("他把伞收了。\n\nHuman: 讲个故事\n\nAssistant:").length;
        assert.equal(WebTokenizerPrompt.count((t) => o200k.encode(t), messages), manual);
    });
});
