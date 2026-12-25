import assert from "node:assert/strict";
import {  describe, it  } from "node:test";

import type { NovelMasterChatMessage } from "../../../src/api/model/message/message.js";
import { Result } from "../../../src/api/common/errors/result.js";
import { unwrap } from "../../helpers/result-unwrap.js";
import {  AnthropicMapper  } from "../../../src/internal/domain/repository/llm-protocol/impl/anthropic/anthropic-content-mapper.js";
import {  OpenaiContentMapper  } from "../../../src/internal/domain/repository/llm-protocol/impl/openai/openai-content-mapper.js";
import {  GeminiMapper  } from "../../../src/internal/domain/repository/llm-protocol/impl/gemini/gemini-content-mapper.js";

// 六期签名适配：两个 mapper 返回 Result，本地同名 wrapper 拆包（失败原样抛出
// AppError），调用点与断言语义零改动。
const chatMessagesToOpenAi = (messages: Parameters<typeof OpenaiContentMapper.chatMessagesTo>[0]) => {
    const result = OpenaiContentMapper.chatMessagesTo(messages);
    if (!result.ok) throw result.error;
    return result.value;
};

/**
 * T-M1 / P1-8：LLM adapter 的 content mapper 出站只输出线格式字段，
 * 块上的内部字段（result / tool / toolUseId）不得漏给厂商。
 */
describe("LLM content mapper 出站只输出线格式字段（T-M1 / P1-8）", () => {
    const messages: NovelMasterChatMessage[] = [
        {
            id: "u1",
            sessionId: "s1",
            seq: 1,
            role: "user",
            hidden: false,
            provider: null,
            createdAtMs: 0,
            content: { blocks: [{ type: "tool_result", toolUseId: "tu1", tool: "read", result: Result.ok("hello") }] },
        },
    ];

    it("Anthropic: tool_result wire 只含 tool_use_id + content", () => {
        const out = AnthropicMapper.chatMessagesTo(messages);
        assert.deepEqual(out, [{ role: "user", content: [{ type: "tool_result", tool_use_id: "tu1", content: "hello" }] }]);
    });

    it("OpenAI: tool 消息 wire 只含 tool_call_id + content", () => {
        const out = chatMessagesToOpenAi(messages);
        assert.deepEqual([{ ...out[0]! }], [{ role: "tool", tool_call_id: "tu1", content: "hello" }]);
    });

    it("Gemini: functionResponse.response.output 只含 content 文本", () => {
        const out = unwrap(GeminiMapper.chatMessagesToContents(messages));
        assert.deepEqual(out, [
            { role: "model", parts: [{ functionCall: { name: "read", args: {}, id: "tu1" } }] },
            { role: "user", parts: [{ functionResponse: { name: "read", response: { output: "hello" }, id: "tu1" } }] },
        ]);
    });
});
