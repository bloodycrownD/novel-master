import assert from "node:assert/strict";
import {  DefaultLlmHttpClient  } from "../../src/internal/infra/http/llm-http-client.js";
import { unwrap } from "../helpers/result-unwrap.js";
import {  describe, it, mock  } from "node:test";
import { MessageBodyText } from "../../src/internal/domain/component/message/message-body-text-formatter.js";
import {  AnthropicProtocolRepository  } from "../../src/internal/domain/repository/llm-protocol/impl/anthropic/anthropic-protocol.repository.js";
import {  AnthropicMapper  } from "../../src/internal/domain/component/llm/anthropic/anthropic-content-mapper.js";
import { TextBlock } from "../../src/api/model/message/content-block.js";
import {  TransportRegistry  } from "../../src/api/driver/transport.js";
import { FetchTransportForTests } from "../helpers/fetch-transport.js";
import { userMessage } from "../helpers/user-message.js";
import { ensureCoreContainerBound, registerInternalRow } from "../helpers/fresh-core.js";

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
            assert.equal(blocks[0].signature, undefined);
        }
    });

    it("T-AD3: 进站 image 与 tool_result 按忽略处理（分支已删除）", () => {
        const blocks = AnthropicMapper.contentToBlocks([
            { type: "image", source: { type: "base64", media_type: "image/png", data: "xxx" } },
            { type: "tool_result", tool_use_id: "tu_1", content: "old result" },
            { type: "text", text: "done" },
        ]);
        assert.deepEqual(blocks, [new TextBlock("done")]);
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

describe("AnthropicProtocolRepository blocks", () => {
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
        ensureCoreContainerBound();
        registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
        const adapter = new AnthropicProtocolRepository();
        const result = unwrap(await adapter.chat({
            baseUrl: "https://api.anthropic.com",
            apiKey: "key",
            vendorModelId: "claude-3-5-sonnet",
            history: [userMessage("hello")],
        }).result);

        assert.equal(result.blocks.length, 2);
        assert.equal(result.blocks[0]!.type, "tool_use");
        assert.ok(MessageBodyText.fromBlocks(result.blocks).includes("summary"));
    });
});
