import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Result } from "../../src/api/common/errors/result.js";
import type { MessageContent, ToolResultBlock } from "../../src/api/model/message/content-block.js";
import { MessageContentCodec } from "../../src/internal/domain/component/message/message-content.codec.js";

describe("MessageContentCodec.parse（T-CB1）", () => {
    it("合法内容返回对象：新块形状与 protocol/signature 原样保留", () => {
        const blocks = [
            { type: "text", protocol: "openai", text: "hello" },
            { type: "thinking", protocol: "anthropic", text: "hmm", signature: "sig-t" },
            { type: "redacted_thinking", protocol: "anthropic", data: "cipher" },
            { type: "tool_use", protocol: "gemini", id: "tu1", name: "grep", input: { pattern: "foo" }, signature: "sig-u" },
            { type: "tool_result", toolUseId: "tu1", tool: "grep", result: { ok: true, value: { matches: [] } } },
        ];
        const parsed = MessageContentCodec.parse(JSON.stringify({ blocks }));
        assert.ok(parsed.ok);
        assert.equal(parsed.value.blocks.length, blocks.length);
        assert.deepEqual(parsed.value.blocks, blocks);
    });

    it("非 JSON 文本 → CHAT_MESSAGE_CORRUPT", () => {
        const parsed = MessageContentCodec.parse("{");
        assert.equal(parsed.ok, false);
        if (parsed.ok) return;
        assert.equal(parsed.error.key, "CHAT_MESSAGE_CORRUPT");
        assert.match(parsed.error.message, /不是合法 JSON/);
    });

    it("JSON 不是对象（数组 / 原始值 / null）→ CHAT_MESSAGE_CORRUPT", () => {
        for (const json of ["[]", "123", "\"x\"", "null"]) {
            const parsed = MessageContentCodec.parse(json);
            assert.equal(parsed.ok, false, json);
            assert.equal(parsed.ok ? undefined : parsed.error.key, "CHAT_MESSAGE_CORRUPT");
        }
    });

    it("缺 blocks 或 blocks 不是数组 → CHAT_MESSAGE_CORRUPT", () => {
        for (const json of ["{}", JSON.stringify({ blocks: "x" }), JSON.stringify({ blocks: null })]) {
            const parsed = MessageContentCodec.parse(json);
            assert.equal(parsed.ok, false, json);
            assert.equal(parsed.ok ? undefined : parsed.error.key, "CHAT_MESSAGE_CORRUPT");
        }
    });

    it("allows empty blocks array", () => {
        const parsed = MessageContentCodec.parse(JSON.stringify({ blocks: [] }));
        assert.ok(parsed.ok);
        assert.deepEqual(parsed.value.blocks, []);
    });
});

describe("MessageContentCodec.parse（T-CB2）", () => {
    it("未知块类型原样保留，不拒绝也不改写", () => {
        const unknown = { type: "video", url: "x", nested: { a: 1 } };
        const parsed = MessageContentCodec.parse(JSON.stringify({ blocks: [unknown, { type: "text", text: "hi" }] }));
        assert.ok(parsed.ok);
        assert.equal(parsed.value.blocks.length, 2);
        assert.deepEqual(parsed.value.blocks[0], unknown);
        assert.deepEqual(parsed.value.blocks[1], { type: "text", text: "hi" });
    });

    it("constraints: tool_result 的失败结果原样读回", () => {
        const blocks = [
            {
                type: "tool_result",
                toolUseId: "tu1",
                tool: "read",
                result: { ok: false, error: { key: "TOOL_FAILED", message: "工具失败" } },
            },
        ];
        const parsed = MessageContentCodec.parse(JSON.stringify({ blocks }));
        assert.ok(parsed.ok);
        const block = parsed.value.blocks[0] as ToolResultBlock;
        assert.equal(block.type, "tool_result");
        assert.equal(block.result.ok, false);
        if (block.result.ok) return;
        assert.match(JSON.stringify(block.result.error), /TOOL_FAILED/);
    });

    it("stringify 往返保持块形状与 protocol", () => {
        const content: MessageContent = {
            blocks: [
                { type: "text", protocol: "openai", text: "原文" },
                { type: "tool_result", toolUseId: "tu2", tool: "write", result: Result.ok({ version: 1 }) },
            ],
        };
        const parsed = MessageContentCodec.parse(MessageContentCodec.stringify(content));
        assert.ok(parsed.ok);
        assert.deepEqual(parsed.value.blocks[0], content.blocks[0]);
        const block = parsed.value.blocks[1] as ToolResultBlock;
        assert.equal(block.type, "tool_result");
        assert.deepEqual(block.result, { ok: true, value: { version: 1 } });
    });
});
