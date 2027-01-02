import { ensureCoreContainerBound, registerInternalRow } from "../../helpers/fresh-core.js";
import assert from "node:assert/strict";
import {  describe, it, mock, afterEach  } from "node:test";
import {  ThinkingBodyCodec  } from "../../../src/internal/domain/component/llm/thinking-body.codec.js";
import {  DefaultLlmHttpClient  } from "../../../src/internal/infra/http/llm-http-client.js";
import { unwrap } from "../../helpers/result-unwrap.js";
import {  GeminiProtocolRepository  } from "../../../src/internal/domain/repository/llm-protocol/impl/gemini/gemini-protocol.repository.js";
import { TransportRegistry, type HttpTransport } from "../../../src/api/driver/transport.js";
import { userMessage } from "../../helpers/user-message.js";

afterEach(() => TransportRegistry.clear());

describe("Gemini thinking body", () => {
    it("ThinkingBodyCodec.apply('gemini') 写入 thinkingConfig", () => {
        const body: Record<string, unknown> = {};
        ThinkingBodyCodec.apply("gemini", body, {
            protocol: "gemini",
            gemini: { thinkingConfig: { thinkingLevel: "medium" } },
        });
        assert.deepEqual(body.generationConfig, {
            thinkingConfig: { thinkingLevel: "medium" },
        });
    });

    it("与已有 generationConfig 合并", () => {
        const body: Record<string, unknown> = {
            generationConfig: { temperature: 0.7 },
        };
        ThinkingBodyCodec.apply("gemini", body, {
            protocol: "gemini",
            gemini: { thinkingConfig: { thinkingLevel: "medium" } },
        });
        assert.deepEqual(body.generationConfig, {
            temperature: 0.7,
            thinkingConfig: { thinkingLevel: "medium" },
        });
    });

    it("未传 thinking 时不写入字段", () => {
        const body: Record<string, unknown> = {};
        ThinkingBodyCodec.apply("gemini", body, undefined);
        assert.equal(body.generationConfig, undefined);
    });

    it("adapter chat body 含 thinkingConfig", async () => {
        let captured: Record<string, unknown> = {};
        const fetchFn = mock.fn(async (_url, init) => {
            captured = JSON.parse(String(init?.body)) as Record<string, unknown>;
            return new Response(
                JSON.stringify({
                    candidates: [{ content: { parts: [{ text: "ok" }] } }],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        });

        const transport: HttpTransport = { name: "test", fetch: fetchFn as typeof fetch, postSse: () => Promise.reject(new Error("streaming not covered by this test")) };
        TransportRegistry.register(transport);
        ensureCoreContainerBound();
        registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
        const adapter = new GeminiProtocolRepository();
        unwrap(await adapter.chat({
            baseUrl: "https://generativelanguage.googleapis.com/v1beta",
            apiKey: "k",
            vendorModelId: "gemini-2.5-flash",
            history: [userMessage("hi")],
            thinking: {
                protocol: "gemini",
                gemini: { thinkingConfig: { thinkingLevel: "medium" } },
            },
        }).result);

        const generationConfig = captured.generationConfig as {
            thinkingConfig?: { thinkingLevel?: string };
        };
        assert.deepEqual(generationConfig.thinkingConfig, { thinkingLevel: "medium" });
    });
});
