import { ensureCoreContainerBound, registerInternalRow } from "../../helpers/fresh-core.js";
import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";
import { GeminiProtocolRepository } from "../../../src/internal/domain/repository/llm-protocol/impl/gemini/gemini-protocol.repository.js";
import { DefaultLlmHttpClient } from "../../../src/internal/infra/http/llm-http-client.js";
import type { LlmStreamEvent } from "../../../src/api/model/llm/index.js";
import { FetchTransportForTests } from "../../helpers/fetch-transport.js";
import { TransportRegistry } from "../../../src/api/driver/transport.js";
import { userMessage } from "../../helpers/user-message.js";
import { blocksFromStreamEvents } from "../../helpers/stream-request.js";

describe("gemini partial stream", () => {
    it("abort mid-stream returns partial text blocks", async () => {
        const sse = [
            'data: {"candidates":[{"content":{"parts":[{"text":"Par"}],"role":"model"}}]}',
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
        ensureCoreContainerBound();
        registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
        const adapter = new GeminiProtocolRepository();
        const request = adapter.streamChat({
            baseUrl: "https://generativelanguage.googleapis.com/v1beta",
            apiKey: "gem-key",
            vendorModelId: "gemini-2.0-flash",
            history: [userMessage("hi")],
        });
        const events: LlmStreamEvent[] = [];
        for (let next = await request.next(); !next.done; next = await request.next()) {
            events.push(next.value);
            if (next.value.type === "CHAT:TEXT_DELTA") {
                request.abort();
            }
        }
        const outcome = await request.result;
        assert.equal(outcome.kind, "cancelled");
        assert.ok(blocksFromStreamEvents(events).some((b) => b.type === "text" && b.text === "Par"));
    });
});
