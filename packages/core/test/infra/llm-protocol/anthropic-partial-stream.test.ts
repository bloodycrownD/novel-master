import assert from "node:assert/strict";
import {  describe, it, mock  } from "node:test";
import {  AnthropicProtocolService  } from "../../../src/api/service/llm-protocol/impl/anthropic/anthropic-protocol.service.js";
import {  AbortScopeFactory  } from "../../../src/internal/domain/component/abort/abort-scope-factory.js";
import {  AnthropicSseParser  } from "../../../src/api/service/llm-protocol/impl/anthropic/anthropic-sse-parser.js";
import { FetchTransportForTests } from "../../helpers/fetch-transport.js";
import { TransportRegistry } from "../../../src/api/driver/transport.js";

describe("anthropic partial stream", () => {
    it("finishAnthropicSsePartial: only thinking → thinking only", () => {
        const parser = AnthropicSseParser.create();
        parser.feed('data: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"partial"}}\n');
        const { blocks } = parser.finishPartial();
        assert.equal(blocks.length, 1);
        assert.equal(blocks[0]?.type, "thinking");
        if (blocks[0]?.type === "thinking") {
            assert.equal(blocks[0].text, "partial");
        }
    });

    it("T4: abort mid-stream returns partial blocks via adapter", async () => {
        const sse = [
            'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Par"}}',
            "",
        ].join("\n");

        const controller = new AbortController();
        const fetchFn = mock.fn(async (_url: string, init?: RequestInit) => {
            const signal = init?.signal;
            if (signal != null) {
                signal.addEventListener("abort", () => {
                    controller.abort();
                });
            }
            const body = new ReadableStream<Uint8Array>({
                start(streamController) {
                    streamController.enqueue(new TextEncoder().encode(sse));
                    controller.abort();
                    streamController.close();
                },
            });
            return new Response(body, {
                status: 200,
                headers: { "Content-Type": "text/event-stream" },
            });
        });

        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: (p) => FetchTransportForTests.postSse({ ...p, fetchFn: fetchFn as typeof globalThis.fetch }) });
        const adapter = new AnthropicProtocolService();
        const result = await adapter.chat({
            baseUrl: "https://api.anthropic.com",
            apiKey: "key",
            vendorModelId: "claude",
            userContent: "hi",
            stream: true,
            scope: AbortScopeFactory.create({ controller }),
        });

        assert.equal(result.blocks.length, 1);
        assert.equal(result.blocks[0]?.type, "text");
        if (result.blocks[0]?.type === "text") {
            assert.equal(result.blocks[0].text, "Par");
        }
    });
});
