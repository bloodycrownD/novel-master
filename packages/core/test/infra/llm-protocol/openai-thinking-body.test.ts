import assert from "node:assert/strict";
import {  describe, it, mock  } from "node:test";
import {  ThinkingBodyCodec  } from "../../../src/internal/domain/component/llm/thinking-body.codec.js";
import {  DefaultLlmHttpClient  } from "../../../src/internal/infra/http/llm-http-client.js";
import { unwrap } from "../../helpers/result-unwrap.js";
import {  OpenaiProtocolRepository  } from "../../../src/internal/domain/repository/llm-protocol/impl/openai/openai-protocol.repository.js";
import {  TransportRegistry  } from "../../../src/api/driver/transport.js";
import { userMessage } from "../../helpers/user-message.js";

/** 把假 fetch 登记成网络传输驱动（实现类构造不再收 fetch 参数，走 TransportRegistry）。 */
function registerFakeFetchTransport(fetchFn: typeof fetch): void {
    TransportRegistry.register({ name: "fake-fetch", fetch: fetchFn, postSse: async () => undefined });
}

function jsonResponse(): Response {
    return new Response(
        JSON.stringify({
            choices: [{ message: { role: "assistant", content: "ok" } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
    );
}

describe("OpenAI thinking body", () => {
    it("ThinkingBodyCodec.apply('openai') 写入 reasoning_effort", () => {
        const body: Record<string, unknown> = { model: "gpt-4o" };
        ThinkingBodyCodec.apply("openai", body, {
            protocol: "openai",
            openai: { reasoning_effort: "high" },
        });
        assert.equal(body.reasoning_effort, "high");
        assert.equal("thinking" in body, false);
        assert.equal("enable_thinking" in body, false);
    });

    it("未传 thinking 时不写入字段", () => {
        const body: Record<string, unknown> = { model: "gpt-4o" };
        ThinkingBodyCodec.apply("openai", body, undefined);
        assert.equal(body.reasoning_effort, undefined);
        assert.equal(body.thinking, undefined);
    });

    it("GLM 型号与 gpt-* 行为一致：仅写入 reasoning_effort", () => {
        for (const model of ["glm-4.7", "glm-5.2"]) {
            const body: Record<string, unknown> = { model };
            ThinkingBodyCodec.apply("openai", body, {
                protocol: "openai",
                openai: { reasoning_effort: "medium" },
            });
            assert.equal(body.reasoning_effort, "medium");
            assert.equal("thinking" in body, false);
            assert.equal("enable_thinking" in body, false);
        }
    });

    it("GLM 型号未传 thinking 时不写入任何思考字段", () => {
        const body: Record<string, unknown> = { model: "glm-4.7" };
        ThinkingBodyCodec.apply("openai", body, undefined);
        assert.equal("reasoning_effort" in body, false);
        assert.equal("thinking" in body, false);
        assert.equal("enable_thinking" in body, false);
    });

    it("协议不匹配时不写入字段", () => {
        const body: Record<string, unknown> = { model: "gpt-4o" };
        ThinkingBodyCodec.apply("openai", body, {
            protocol: "anthropic",
            anthropic: { type: "enabled", budget_tokens: 1000 },
        });
        assert.equal(body.reasoning_effort, undefined);
    });

    it("adapter chat body 含 reasoning_effort", async () => {
        let captured: Record<string, unknown> = {};
        const fetchFn = mock.fn(async (_url, init) => {
            captured = JSON.parse(String(init?.body)) as Record<string, unknown>;
            return jsonResponse();
        });

        registerFakeFetchTransport(fetchFn as typeof fetch);
        const adapter = new OpenaiProtocolRepository(new DefaultLlmHttpClient());
        unwrap(await adapter.chat({
            baseUrl: "https://api.example.com/v1",
            apiKey: "k",
            vendorModelId: "gpt-4o",
            history: [userMessage("hi")],
            thinking: {
                protocol: "openai",
                openai: { reasoning_effort: "medium" },
            },
        }).result);

        assert.equal(captured.reasoning_effort, "medium");
    });

    it("thinking 开启时禁用 text-only shortcut 并写入 reasoning_effort", async () => {
        let captured: Record<string, unknown> = {};
        const fetchFn = mock.fn(async (_url, init) => {
            captured = JSON.parse(String(init?.body)) as Record<string, unknown>;
            return jsonResponse();
        });

        registerFakeFetchTransport(fetchFn as typeof fetch);
        const adapter = new OpenaiProtocolRepository(new DefaultLlmHttpClient());
        unwrap(await adapter.chat({
            baseUrl: "https://api.example.com/v1",
            apiKey: "k",
            vendorModelId: "gpt-4o",
            history: [userMessage("hi")],
            thinking: {
                protocol: "openai",
                openai: { reasoning_effort: "low" },
            },
        }).result);

        assert.equal(captured.reasoning_effort, "low");
        const messages = captured.messages as unknown[];
        assert.ok(Array.isArray(messages));
        assert.ok(messages.length >= 1);
    });

    it("GLM 型号走 adapter chat（buildBody）仅写入 reasoning_effort", async () => {
        let captured: Record<string, unknown> = {};
        const fetchFn = mock.fn(async (_url, init) => {
            captured = JSON.parse(String(init?.body)) as Record<string, unknown>;
            return jsonResponse();
        });

        registerFakeFetchTransport(fetchFn as typeof fetch);
        const adapter = new OpenaiProtocolRepository(new DefaultLlmHttpClient());
        unwrap(await adapter.chat({
            baseUrl: "https://open.bigmodel.cn/api/coding/paas/v4",
            apiKey: "k",
            vendorModelId: "glm-4.7",
            history: [userMessage("hi")],
            thinking: {
                protocol: "openai",
                openai: { reasoning_effort: "medium" },
            },
        }).result);

        assert.equal(captured.reasoning_effort, "medium");
        assert.equal("thinking" in captured, false);
        assert.equal("enable_thinking" in captured, false);
    });

    it("GLM 型号未传 thinking 时不写入任何思考字段", async () => {
        let captured: Record<string, unknown> = {};
        const fetchFn = mock.fn(async (_url, init) => {
            captured = JSON.parse(String(init?.body)) as Record<string, unknown>;
            return jsonResponse();
        });

        registerFakeFetchTransport(fetchFn as typeof fetch);
        const adapter = new OpenaiProtocolRepository(new DefaultLlmHttpClient());
        unwrap(await adapter.chat({
            baseUrl: "https://open.bigmodel.cn/api/coding/paas/v4",
            apiKey: "k",
            vendorModelId: "glm-4.7",
            history: [userMessage("hi")],
        }).result);

        assert.equal("reasoning_effort" in captured, false);
        assert.equal("thinking" in captured, false);
        assert.equal("enable_thinking" in captured, false);
    });
});
