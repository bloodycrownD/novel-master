import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Json } from "../../src/api/common/util/json.js";
import type { MessageContent, ToolResultBlock } from "../../src/api/model/message/content-block.js";

function parseRoundTrip(content: unknown): MessageContent {
    const parsed = Json.parseObject(JSON.stringify(content));
    assert.ok(parsed.ok);
    assert.ok(Array.isArray(parsed.value.blocks));
    return parsed.value as unknown as MessageContent;
}

describe("正文块 JSON 往返（T-CB1）", () => {
    it("新块形状与 protocol/signature 原样保留", () => {
        const blocks = [
            { type: "text", protocol: "openai", text: "hello" },
            { type: "thinking", protocol: "anthropic", text: "hmm", signature: "sig-t" },
            { type: "redacted_thinking", protocol: "anthropic", data: "cipher" },
            { type: "tool_use", protocol: "gemini", id: "tu1", name: "grep", input: { pattern: "foo" }, signature: "sig-u" },
            { type: "tool_result", toolUseId: "tu1", tool: "grep", result: { ok: true, value: { matches: [] } } },
        ];
        assert.deepEqual(parseRoundTrip({ blocks }).blocks, blocks);
    });

    it("空 blocks 数组往返", () => {
        assert.deepEqual(parseRoundTrip({ blocks: [] }).blocks, []);
    });
});

describe("正文块 JSON 往返（T-CB2）", () => {
    it("未知块类型原样保留，不拒绝也不改写", () => {
        const unknown = { type: "video", url: "x", nested: { a: 1 } };
        const blocks = parseRoundTrip({ blocks: [unknown, { type: "text", text: "hi" }] }).blocks;
        assert.equal(blocks.length, 2);
        assert.deepEqual(blocks[0], unknown);
        assert.deepEqual(blocks[1], { type: "text", text: "hi" });
    });

    it("tool_result 的失败结果原样读回", () => {
        const block = parseRoundTrip({ blocks: [{ type: "tool_result", toolUseId: "tu1", tool: "read", result: { ok: false, error: { key: "TOOL_FAILED", message: "工具失败" } } }] }).blocks[0] as ToolResultBlock;
        assert.equal(block.type, "tool_result");
        assert.equal(block.result.ok, false);
        assert.match(JSON.stringify(block.result), /TOOL_FAILED/);
    });
});
