import { ensureCoreContainerBound, registerInternalRow } from "../../helpers/fresh-core.js";
import assert from "node:assert/strict";
import {  afterEach, describe, it, mock  } from "node:test";
import {  AnthropicProtocolRepository  } from "../../../src/internal/domain/repository/llm-protocol/impl/anthropic/anthropic-protocol.repository.js";
import {  DefaultLlmHttpClient  } from "../../../src/internal/infra/http/llm-http-client.js";
import { TransportRegistry } from "../../../src/api/driver/transport.js";
import { unwrap } from "../../helpers/result-unwrap.js";
import { userMessage } from "../../helpers/user-message.js";

afterEach(() => TransportRegistry.clear());

/** 走仓储公开入口：工具名编码在出站 body 里，回程 name 映射在 blocks 里（私有 helper 不导出）。 */
async function chatWithTools(toolNames: string[], responseToolName: string) {
    let body: Record<string, unknown> = {};
    const fetchFn = mock.fn(async (_url: string, init?: RequestInit) => {
        body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(
            JSON.stringify({
                content: [{ type: "tool_use", id: "t1", name: responseToolName, input: {} }],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
        );
    });
    TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: () => Promise.reject(new Error("not used")) });
    ensureCoreContainerBound();
    registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
    const repo = new AnthropicProtocolRepository();
    const result = unwrap(await repo.chat({
        baseUrl: "https://api.anthropic.com",
        apiKey: "k",
        vendorModelId: "claude",
        history: [userMessage("hi")],
        tools: toolNames.map((name) => ({ name, description: name, inputSchema: { type: "object" } })),
    }).result);
    return { body, result };
}

describe("anthropic tool name wire encoding", () => {
    it("leaves wire-safe names unchanged", async () => {
        const { body } = await chatWithTools(["read", "vfs_read"], "read");
        const tools = body.tools as Array<{ name: string }>;
        assert.equal(tools[0]?.name, "read");
        assert.equal(tools[1]?.name, "vfs_read");
    });

    it("replaces dots with underscores", async () => {
        const { body } = await chatWithTools(["foo.bar"], "foo_bar");
        const tools = body.tools as Array<{ name: string }>;
        assert.equal(tools[0]?.name, "foo_bar");
    });

    it("round-trips canonical names via wire mapping", async () => {
        const { body, result } = await chatWithTools(["foo.bar", "read"], "foo_bar");
        const tools = body.tools as Array<{ name: string }>;
        assert.deepEqual(tools.map((t) => t.name), ["foo_bar", "read"]);
        const toolUse = result.blocks.find((b) => b.type === "tool_use");
        assert.ok(toolUse && toolUse.type === "tool_use");
        assert.equal(toolUse.name, "foo.bar", "wire 名回程还原成规范名");
    });

    it("safe-only tools skip wire mapping", async () => {
        const { body, result } = await chatWithTools(["read"], "read");
        const tools = body.tools as Array<{ name: string }>;
        assert.equal(tools[0]?.name, "read");
        const toolUse = result.blocks.find((b) => b.type === "tool_use");
        assert.ok(toolUse && toolUse.type === "tool_use");
        assert.equal(toolUse.name, "read");
    });
});
