import assert from "node:assert/strict";
import {  AbortScopeFactory  } from "../../../src/internal/domain/component/abort/abort-scope-factory.js";
import {  describe, it, mock, afterEach  } from "node:test";
import {  ThinkingBody  } from "../../../src/api/service/llm-protocol/impl/apply-thinking-to-body.js";
import {  GeminiProtocolService  } from "../../../src/api/service/llm-protocol/impl/gemini/gemini-protocol.service.js";
import { TransportRegistry, type HttpTransport } from "../../../src/api/driver/transport.js";

afterEach(() => TransportRegistry.clear());

describe("Gemini thinking body", () => {
    it("ThinkingBody.apply('gemini') 写入 thinkingConfig", () => {
        const body: Record<string, unknown> = {};
        ThinkingBody.apply("gemini", body, {
            protocol: "gemini",
            gemini: { thinkingConfig: { thinkingBudget: -1 } },
        });
        assert.deepEqual(body.generationConfig, {
            thinkingConfig: { thinkingBudget: -1 },
        });
    });

    it("与已有 generationConfig 合并", () => {
        const body: Record<string, unknown> = {
            generationConfig: { temperature: 0.7 },
        };
        ThinkingBody.apply("gemini", body, {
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
        ThinkingBody.apply("gemini", body, undefined);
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
        const adapter = new GeminiProtocolService();
        await adapter.chat({
            baseUrl: "https://generativelanguage.googleapis.com/v1beta",
            apiKey: "k",
            vendorModelId: "gemini-2.5-flash",
            userContent: "hi",
            scope: AbortScopeFactory.create({ controller: new AbortController() }),
            thinking: {
                protocol: "gemini",
                gemini: { thinkingConfig: { thinkingBudget: -1 } },
            },
        });

        const generationConfig = captured.generationConfig as {
            thinkingConfig?: { thinkingBudget?: number };
        };
        assert.deepEqual(generationConfig.thinkingConfig, { thinkingBudget: -1 });
    });
});
