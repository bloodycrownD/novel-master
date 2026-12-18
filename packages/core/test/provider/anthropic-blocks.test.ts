import assert from "node:assert/strict";
import {  describe, it, mock  } from "node:test";
import {  AnthropicProtocolService  } from "../../src/api/service/llm-protocol/impl/anthropic/anthropic-protocol.service.js";
import {  AnthropicMapper  } from "../../src/api/service/llm-protocol/impl/anthropic/anthropic-content-mapper.js";
import {  TransportRegistry  } from "../../src/api/driver/transport.js";
import { FetchTransportForTests } from "../helpers/fetch-transport.js";
import {  AbortScopeFactory  } from "../../src/internal/domain/component/abort/abort-scope-factory.js";

describe("anthropic content mapper", () => {
    it("drops empty text segments from API response", () => {
        const blocks = AnthropicMapper.contentToBlocks([
            { type: "text", text: "" },
            { type: "tool_use", id: "tu_1", name: "grep", input: {} },
        ]);
        assert.equal(blocks.length, 1);
        assert.equal(blocks[0]!.type, "tool_use");
    });

    it("maps tool_use and text from API response", () => {
        const blocks = AnthropicMapper.contentToBlocks([
            {
                type: "tool_use",
                id: "tu_1",
                name: "grep",
                input: { pattern: "foo" },
            },
            { type: "text", text: "done" },
        ]);
        assert.equal(blocks.length, 2);
        assert.equal(blocks[0]!.type, "tool_use");
        assert.equal(blocks[1]!.type, "text");
        assert.equal(blocks[1]!.type === "text" && blocks[1].text, "done");
    });

    it("parses thinking without signature (legacy payload)", () => {
        const blocks = AnthropicMapper.contentToBlocks([
            { type: "thinking", thinking: "old" },
        ]);
        assert.equal(blocks.length, 1);
        if (blocks[0]?.type === "thinking") {
            assert.equal(blocks[0].text, "old");
            assert.equal(blocks[0].thinkingSignature, undefined);
        }
    });

    it("blocksToAnthropicContent includes tool_use", () => {
        const api = AnthropicMapper.blocksToContent([
            {
                type: "tool_use",
                id: "tu_1",
                name: "grep",
                input: { pattern: "x" },
            },
        ]);
        assert.equal(api[0]?.type, "tool_use");
    });
});

describe("AnthropicProtocolService blocks", () => {
    it("returns blocks from multi-part response", async () => {
        const fetchFn = mock.fn(async () => {
            return new Response(
                JSON.stringify({
                    content: [
                        {
                            type: "tool_use",
                            id: "tu_1",
                            name: "grep",
                            input: { pattern: "foo" },
                        },
                        { type: "text", text: "summary" },
                    ],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        });

        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: (p) => FetchTransportForTests.postSse({ ...p, fetchFn: fetchFn as typeof globalThis.fetch }) });
        const adapter = new AnthropicProtocolService();
        const result = await adapter.chat({
            scope: AbortScopeFactory.create(),
            baseUrl: "https://api.anthropic.com",
            apiKey: "key",
            vendorModelId: "claude-3-5-sonnet",
            userContent: "hello",
        });

        assert.equal(result.blocks.length, 2);
        assert.equal(result.blocks[0]!.type, "tool_use");
        assert.ok(result.assistantText.includes("summary"));
    });
});
