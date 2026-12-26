import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  AnthropicMapper  } from "../../../src/internal/domain/component/llm/anthropic/anthropic-content-mapper.js";
import type { NovelMasterChatMessage } from "../../../src/api/model/message/message.js";
import { Result } from "../../../src/api/common/errors/result.js";

/**
 * 补齐 NovelMasterChatMessage 的持久化字段：mapper 只读 role 与 content，其余字段给固定占位值。
 */
function msg(role: string, content: NovelMasterChatMessage["content"]): NovelMasterChatMessage {
    return { id: "m", sessionId: "s", seq: 0, role, content, provider: null, createdAtMs: 0, hidden: false };
}


describe("anthropic thinking signature", () => {
    it("parses thinking block with signature", () => {
        const blocks = AnthropicMapper.contentToBlocks([
            {
                type: "thinking",
                thinking: "internal",
                signature: "sig-anthropic-123",
            },
        ]);
        assert.equal(blocks.length, 1);
        assert.equal(blocks[0]?.type, "thinking");
        if (blocks[0]?.type === "thinking") {
            assert.equal(blocks[0].text, "internal");
            assert.equal(blocks[0].signature, "sig-anthropic-123");
        }
    });

    it("round-trips thinking signature on outbound content", () => {
        const api = AnthropicMapper.blocksToContent([
            {
                type: "thinking",
                text: "plan",
                signature: "sig-out",
            },
        ]);
        assert.equal(api[0]?.type, "thinking");
        assert.equal(api[0]?.signature, "sig-out");
        const back = AnthropicMapper.contentToBlocks(api);
        assert.equal(back[0]?.type, "thinking");
        if (back[0]?.type === "thinking") {
            assert.equal(back[0].signature, "sig-out");
        }
    });

    it("parses signature-only thinking (display omitted)", () => {
        const blocks = AnthropicMapper.contentToBlocks([
            { type: "thinking", thinking: "", signature: "sig-only" },
        ]);
        assert.equal(blocks.length, 1);
        if (blocks[0]?.type === "thinking") {
            assert.equal(blocks[0].text, "");
            assert.equal(blocks[0].signature, "sig-only");
        }
    });

    it("round-trips redacted_thinking verbatim", () => {
        const wire = [{ type: "redacted_thinking", data: "opaque-blob-xyz" }];
        const blocks = AnthropicMapper.contentToBlocks(wire);
        assert.equal(blocks.length, 1);
        assert.equal(blocks[0]?.type, "redacted_thinking");
        if (blocks[0]?.type === "redacted_thinking") {
            assert.equal(blocks[0].data, "opaque-blob-xyz");
        }
        const api = AnthropicMapper.blocksToContent(blocks);
        assert.deepEqual(JSON.parse(JSON.stringify(api)), wire);
    });

    it("chatMessagesToAnthropic preserves thinking before tool_use with signature", () => {
        const messages: NovelMasterChatMessage[] = [
            msg("assistant", {
                blocks: [
                    {
                        type: "thinking",
                        text: "plan",
                        signature: "sig-turn",
                    },
                    {
                        type: "tool_use",
                        id: "tu_1",
                        name: "read",
                        input: { path: "/a" },
                    },
                ],
            }),
            msg("user", {
                blocks: [
                    {
                        type: "tool_result",
                        toolUseId: "tu_1",
                        tool: "read",
                        result: Result.ok("ok"),
                    },
                ],
            }),
        ];
        const out = AnthropicMapper.chatMessagesTo(messages);
        const assistant = out.find((m) => m.role === "assistant");
        assert.ok(assistant);
        assert.equal(assistant!.content[0]?.type, "thinking");
        assert.equal(assistant!.content[0]?.signature, "sig-turn");
        assert.equal(assistant!.content[1]?.type, "tool_use");
    });
});
