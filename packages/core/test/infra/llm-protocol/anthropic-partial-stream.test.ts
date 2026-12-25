import assert from "node:assert/strict";
import {  describe, it, mock  } from "node:test";
import {  AnthropicProtocolRepository  } from "../../../src/internal/domain/repository/llm-protocol/impl/anthropic/anthropic-protocol.repository.js";
import {  DefaultLlmHttpClient  } from "../../../src/internal/infra/http/llm-http-client.js";
import {  AnthropicSseParser  } from "../../../src/internal/domain/repository/llm-protocol/impl/anthropic/anthropic-sse-parser.js";
import type { InFlightRequest } from "../../../src/api/common/cancel/in-flight-request.js";
import type { LlmChatResult } from "../../../src/api/model/llm/index.js";
import { FetchTransportForTests } from "../../helpers/fetch-transport.js";
import { TransportRegistry } from "../../../src/api/driver/transport.js";
import { userMessage } from "../../helpers/user-message.js";

describe("anthropic partial stream", () => {
    it("finishAnthropicSsePartial: only thinking → thinking only", () => {
        const parser = new AnthropicSseParser();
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

        const fetchFn = mock.fn(async () => {
            const body = new ReadableStream<Uint8Array>({
                start(streamController) {
                    streamController.enqueue(new TextEncoder().encode(sse));
                    streamController.close();
                },
            });
            return new Response(body, {
                status: 200,
                headers: { "Content-Type": "text/event-stream" },
            });
        });

        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: (p) => FetchTransportForTests.postSse({ ...p, fetchFn: fetchFn as typeof globalThis.fetch }) });
        const adapter = new AnthropicProtocolRepository(new DefaultLlmHttpClient());
        let endResult: LlmChatResult | undefined;
        let inFlight: InFlightRequest<LlmChatResult> | undefined;
        inFlight = adapter.chat({
            baseUrl: "https://api.anthropic.com",
            apiKey: "key",
            vendorModelId: "claude",
            history: [userMessage("hi")],
            stream: true,
            onStream: (ev) => {
                if (ev.type === "CHAT:TEXT_DELTA") {
                    inFlight!.abort();
                }
                if (ev.type === "CHAT:END") {
                    endResult = ev.result;
                }
            },
        });
        const outcome = await inFlight.result;
        assert.equal(outcome.kind, "cancelled");
        assert.ok(endResult);
        assert.equal(endResult!.blocks.length, 1);
        assert.equal(endResult!.blocks[0]?.type, "text");
        if (endResult!.blocks[0]?.type === "text") {
            assert.equal(endResult!.blocks[0].text, "Par");
        }
    });
});
