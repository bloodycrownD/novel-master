/**
 * McpClient 测试：自己走 Streamable HTTP 的 JSON-RPC 传输——握手与预算、会话/协议版本
 * 的吸收与回带、分页、断线重握手重试一次、原始响应归类、在途终止。
 *
 * 旧 transport-http / client-official-mcp 的用例迁到这里：官方 SDK 传输
 * （HttpMcpTransport / OfficialMcpClient）已整体移除，McpClient 自写协议，注入缝是
 * LlmHttpClient.startFetchRaw。头构造与 SSE 帧解析的纯逻辑由 transport-request-headers /
 * transport-sse-frames 两个文件单独锁住；SDK 适配层专属的意图（setProtocolVersion 回调、
 * start/close 生命周期、onmessage/onerror 投递、send 级附加头）随官方客户端一起退役。
 *
 * @module test/mcp/mcp-client.test
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LATEST_PROTOCOL_VERSION } from "@modelcontextprotocol/client";
import { AppError } from "../../src/api/common/errors/app-error.js";
import { Cancelled, Completed } from "../../src/api/common/errors/outcome.js";
import type { HttpRawResponse } from "../../src/api/common/net/http-util.js";
import { Result } from "../../src/api/common/errors/result.js";
import type { InFlightRequest } from "../../src/api/common/cancel/in-flight-request.js";
import { McpServer } from "../../src/api/model/mcp/mcp-server.js";
import { McpServerDto } from "../../src/api/model/mcp/mcp-server.dto.js";
import type { Sessioned } from "../../src/api/model/mcp/mcp-tool-definition.js";
import type { LlmHttpClient } from "../../src/internal/infra/http/llm-http-client.js";
import { McpClient } from "../../src/internal/infra/mcp/impl/mcp-client.js";
import { McpTransportError } from "../../src/internal/infra/mcp/ports/mcp-transport.port.js";
import { ensureCoreContainerBound, registerInternalRow } from "../helpers/fresh-core.js";

const MCP_URL = "https://mcp.example.com/mcp";

/** mock 要回的一条原始 HTTP 响应：状态码 + 响应头 + 响应体原文；failWith 配了则内层 Result 失败（网络层失败），hang 配了则挂起到 abort 才以取消落定。 */
interface RawReply {
    readonly status?: number;
    readonly headers?: Record<string, string>;
    readonly bodyText?: string;
    readonly failWith?: AppError;
    readonly hang?: boolean;
}

/** mock 记录下来的单次请求。 */
interface RecordedRequest {
    readonly url: string;
    readonly headers: Record<string, string>;
    readonly body: string;
}

interface Harness {
    readonly client: McpClient;
    readonly requests: RecordedRequest[];
    /** 在途请求被终止的次数（预算到期与调用方中止都记在这里）。 */
    readonly aborts: number[];
}

/**
 * 假 HTTP 客户端：只有 startFetchRaw 被 McpClient 使用（其余方法误触即抛）；
 * 响应按调用序逐条消费，请求全记录。
 */
const makeHarness = (replies: readonly RawReply[]): Harness => {
    const requests: RecordedRequest[] = [];
    const aborts: number[] = [];
    let index = 0;
    const http: LlmHttpClient = {
        startGetJson: () => {
            throw new Error("MCP 客户端不应走 startGetJson");
        },
        startPostJson: () => {
            throw new Error("MCP 客户端不应走 startPostJson");
        },
        startPostSse: () => {
            throw new Error("MCP 客户端不应走 startPostSse");
        },
        startFetchRaw: (p) => {
            requests.push({ url: p.url, headers: { ...p.headers }, body: p.body });
            const reply = replies[index];
            index += 1;
            if (reply === undefined) throw new Error("mock: 未配置对应请求的响应");
            if (reply.hang === true) {
                let settle: ((outcome: Cancelled) => void) | null = null;
                const result = new Promise<Cancelled>((resolve) => {
                    settle = resolve;
                });
                return { result, abort: () => { aborts.push(aborts.length); settle?.(new Cancelled("user-stop")); } };
            }
            if (reply.failWith !== undefined) {
                return { result: Promise.resolve(new Completed(Result.err(reply.failWith))), abort: () => undefined };
            }
            const raw: HttpRawResponse = { status: reply.status ?? 200, headers: new Headers(reply.headers ?? {}), bodyText: reply.bodyText ?? "" };
            return { result: Promise.resolve(new Completed(Result.ok(raw))), abort: () => undefined };
        },
    };
    ensureCoreContainerBound();
    registerInternalRow("llmHttpClient", http as never);
    return { client: new McpClient(), requests, aborts };
};

/** 服务器读取 DTO：编号固定，会话 / 超时 / 令牌按需覆盖。 */
const server = (overrides: { readonly sessionId?: string | null; readonly timeoutMs?: number; readonly authToken?: string | null } = {}): McpServerDto =>
    new McpServerDto(new McpServer("srv", "", true, "http", MCP_URL, "none", null, { timeoutMs: overrides.timeoutMs ?? 5_000 }, {}, 100, 100), overrides.authToken ?? null, overrides.sessionId ?? null);

/** 一条 application/json 的 JSON-RPC 响应（编号恒 1，McpClient 每条请求都用同一个编号）。 */
const json = (result: unknown, headers?: Record<string, string>): RawReply => ({ status: 200, headers: { "content-type": "application/json", ...headers }, bodyText: JSON.stringify({ jsonrpc: "2.0", id: 1, result }) });

/** 通知响应：202 空体（openSession 对通知只查状态码，不解析体）。 */
const notified: RawReply = { status: 202, bodyText: "" };

const methodOf = (body: string): string => (JSON.parse(body) as { method?: string }).method ?? "";
const paramsOf = (body: string): unknown => (JSON.parse(body) as { params?: unknown }).params;

/** 拆成功分支返回 Sessioned；其它分支直接判用例失败。 */
const completedSessioned = async <T>(request: InFlightRequest<Sessioned<T>>): Promise<Sessioned<T>> => {
    const outcome = await request.result;
    if (outcome.kind !== "completed") assert.fail(`期望 completed，实际：${outcome.kind}`);
    return outcome.value;
};

/** 拆失败分支返回 AppError（cause 上挂着 McpTransportError）；其它分支直接判用例失败。 */
const failedOutcome = async (request: InFlightRequest<unknown>): Promise<AppError> => {
    const outcome = await request.result;
    if (outcome.kind !== "failed") assert.fail(`期望 failed，实际：${outcome.kind}`);
    return outcome.error;
};

describe("McpClient 握手与名单拉取", () => {
    it("握手先发 initialize（声明最新协议版本与客户端信息）再发 initialized 通知（202 空体即可），listTools 返回 name / description / 入参 Schema 窄投影", async () => {
        const emptyObjectSchema = { type: "object", properties: {} };
        const h = makeHarness([
            json({ protocolVersion: "2025-03-26", capabilities: {}, serverInfo: { name: "stub", version: "1" } }),
            notified,
            { status: 200, headers: { "content-type": "application/json" }, bodyText: JSON.stringify({ jsonrpc: "2.0", id: 1, result: { tools: [
                { name: "read", description: "读一下", inputSchema: emptyObjectSchema },
                { name: "write", inputSchema: emptyObjectSchema },
                { description: "没有名字的条目被过滤" },
            ] } }) },
        ]);
        const listed = await completedSessioned(h.client.listTools(server()));
        assert.deepEqual(listed.value, [
            { name: "read", description: "读一下", inputSchema: emptyObjectSchema },
            { name: "write", inputSchema: emptyObjectSchema },
        ]);
        assert.deepEqual(h.requests.map((request) => methodOf(request.body)), ["initialize", "notifications/initialized", "tools/list"]);
        assert.equal(h.requests[0]?.url, MCP_URL);
        const initParams = paramsOf(h.requests[0]?.body ?? "") as { protocolVersion: string; clientInfo: { name: string; version: string } };
        assert.equal(initParams.protocolVersion, LATEST_PROTOCOL_VERSION);
        assert.deepEqual(initParams.clientInfo, { name: "novel-master", version: "0.0.0" });
        // 通知无编号无参数；每条请求都经 McpRequestHeaders 带上固定头（头表细节由 transport-request-headers 锁住）。
        const notify = JSON.parse(h.requests[1]?.body ?? "") as Record<string, unknown>;
        assert.equal("id" in notify, false);
        assert.equal(h.requests[0]?.headers["Content-Type"], "application/json");
        assert.equal(h.requests[0]?.headers["Accept"], "application/json, text/event-stream");
    });

    it("带已有会话编号直接调用：首个请求就是 tools/list 并回带会话头，不握手", async () => {
        const h = makeHarness([json({ tools: [] }, { "mcp-session-id": "sess-1" })]);
        const listed = await completedSessioned(h.client.listTools(server({ sessionId: "sess-1" })));
        assert.deepEqual(h.requests.map((request) => methodOf(request.body)), ["tools/list"]);
        assert.equal(h.requests[0]?.headers["Mcp-Session-Id"], "sess-1");
        // 会话编号与入参一致 → 不算变化，不回传新编号。
        assert.equal(listed.sessionId, null);
    });

    it("从 initialize 响应头（键名全小写）吸收 Mcp-Session-Id 并在后续请求回带，新会话编号随结果交还；首个请求本身不带会话与版本头", async () => {
        const h = makeHarness([
            json({ protocolVersion: "2025-03-26" }, { "mcp-session-id": "sess-abc" }),
            notified,
            json({ tools: [] }),
        ]);
        const listed = await completedSessioned(h.client.listTools(server()));
        const first = h.requests[0]?.headers ?? {};
        assert.equal("Mcp-Session-Id" in first, false);
        assert.equal("MCP-Protocol-Version" in first, false);
        assert.equal(h.requests[2]?.headers["Mcp-Session-Id"], "sess-abc");
        assert.equal(listed.sessionId, "sess-abc");
    });

    it("initialize 结果未声明版本时，从响应头吸收 MCP-Protocol-Version 并带回", async () => {
        const h = makeHarness([
            json({}, { "mcp-protocol-version": "2024-11-05" }),
            notified,
            json({ tools: [] }),
        ]);
        await completedSessioned(h.client.listTools(server()));
        assert.equal(h.requests[2]?.headers["MCP-Protocol-Version"], "2024-11-05");
    });

    it("listTools 分页：nextCursor 续拉第二页拼成一份名单，会话编号变化随结果交还", async () => {
        const h = makeHarness([
            json({ protocolVersion: "2025-03-26" }),
            notified,
            json({ tools: [{ name: "a" }], nextCursor: "c2" }),
            json({ tools: [{ name: "b" }] }, { "mcp-session-id": "sess-new" }),
        ]);
        const listed = await completedSessioned(h.client.listTools(server()));
        assert.deepEqual(listed.value, [{ name: "a" }, { name: "b" }]);
        assert.deepEqual(h.requests.map((request) => methodOf(request.body)), ["initialize", "notifications/initialized", "tools/list", "tools/list"]);
        assert.deepEqual(paramsOf(h.requests[3]?.body ?? ""), { cursor: "c2" });
        assert.equal(listed.sessionId, "sess-new");
    });

    it("authToken 经接线产出 Bearer 头", async () => {
        const h = makeHarness([json({ tools: [] })]);
        await completedSessioned(h.client.listTools(server({ sessionId: "sess-1", authToken: "tok-1" })));
        assert.equal(h.requests[0]?.headers["Authorization"], "Bearer tok-1");
    });
});

describe("McpClient callTool 编排", () => {
    it("callTool 原样返回 CallToolResult，入参进 arguments（非对象入参回落空对象）", async () => {
        const h = makeHarness([
            json({ content: [{ type: "text", text: "done" }], isError: false }),
            json({ content: [], isError: true }),
            json({ content: [], isError: false }),
        ]);
        const target = server({ sessionId: "sess-1" });
        const called = await completedSessioned(h.client.callTool(target, "read", { path: "a.txt" }));
        assert.deepEqual(called.value, { content: [{ type: "text", text: "done" }], isError: false });
        assert.deepEqual(paramsOf(h.requests[0]?.body ?? ""), { name: "read", arguments: { path: "a.txt" } });
        const errored = await completedSessioned(h.client.callTool(target, "slow", {}));
        assert.deepEqual(errored.value, { content: [], isError: true });
        await completedSessioned(h.client.callTool(target, "x", "不是对象"));
        assert.deepEqual(paramsOf(h.requests[2]?.body ?? ""), { name: "x", arguments: {} });
    });

    it("断线重握手重试一次：网络层失败（无 raw）触发重新握手再试成功", async () => {
        const h = makeHarness([
            { failWith: new AppError("INFRA_UNEXPECTED_ERROR", { detail: "fetch failed" }) },
            json({ protocolVersion: "2025-03-26" }),
            notified,
            json({ content: [{ type: "text", text: "retried" }], isError: false }),
        ]);
        const called = await completedSessioned(h.client.callTool(server({ sessionId: "sess-1" }), "read", {}));
        assert.deepEqual(called.value, { content: [{ type: "text", text: "retried" }], isError: false });
        assert.deepEqual(h.requests.map((request) => methodOf(request.body)), ["tools/call", "initialize", "notifications/initialized", "tools/call"]);
    });

    it("带 raw 的失败（HTTP 500）不触发重握手重试", async () => {
        const h = makeHarness([{ status: 500, headers: { "content-type": "text/html" }, bodyText: "<html>oops</html>" }]);
        const error = await failedOutcome(h.client.callTool(server({ sessionId: "sess-1" }), "read", {}));
        assert.equal(h.requests.length, 1);
        assert.ok(error.cause instanceof McpTransportError);
        assert.equal((error.cause as McpTransportError).raw?.status, 500);
    });

    it("在途终止：挂住的调用被 abort 后以取消原样交还，不包成错误", async () => {
        const h = makeHarness([{ hang: true }]);
        const pending = h.client.callTool(server({ sessionId: "sess-1" }), "slow", {});
        await new Promise((resolve) => setTimeout(resolve, 50));
        pending.abort();
        const outcome = await pending.result;
        assert.equal(outcome.kind, "cancelled");
        assert.equal(h.aborts.length, 1);
    });

    it("握手预算：全挂住时 timeoutMs 到点中止在途请求，按握手失败交还", async () => {
        const h = makeHarness([{ hang: true }]);
        const error = await failedOutcome(h.client.listTools(server({ timeoutMs: 100 })));
        assert.ok(error.cause instanceof McpTransportError);
        assert.match((error.cause as McpTransportError).message, /预算内未完成握手/);
        assert.equal(h.aborts.length, 1);
        assert.equal(h.requests[0]?.headers["Content-Type"], "application/json");
    });
});

describe("McpClient 原始响应归类", () => {
    it("非 2xx 不吞 body：raw 保留原文，401 附带 WWW-Authenticate", async () => {
        const wwwAuthenticate = 'Bearer resource_metadata="https://x/.well-known/oauth-authorization-server", error="invalid_token"';
        const h = makeHarness([{ status: 401, headers: { "www-authenticate": wwwAuthenticate }, bodyText: "" }]);
        const error = await failedOutcome(h.client.listTools(server({ sessionId: "sess-1" })));
        assert.ok(error.cause instanceof McpTransportError);
        const transport = error.cause as McpTransportError;
        assert.match(transport.message, /HTTP 401/);
        assert.equal(transport.raw?.status, 401);
        assert.equal(transport.raw?.body, "");
        assert.equal(transport.wwwAuthenticate, wwwAuthenticate);
    });

    it("500 的 HTML 网关页原文进 raw", async () => {
        const html = "<html><title>502 Bad Gateway</title></html>";
        const h = makeHarness([{ status: 500, headers: { "content-type": "text/html" }, bodyText: html }]);
        const error = await failedOutcome(h.client.listTools(server({ sessionId: "sess-1" })));
        const transport = error.cause as McpTransportError;
        assert.equal(transport.raw?.status, 500);
        assert.equal(transport.raw?.contentType, "text/html");
        assert.equal(transport.raw?.body, html);
    });

    it("2xx 但 content-type 不支持：抛带 raw 的错误", async () => {
        const h = makeHarness([{ status: 200, headers: { "content-type": "text/html" }, bodyText: "<html>ok</html>" }]);
        const error = await failedOutcome(h.client.listTools(server({ sessionId: "sess-1" })));
        const transport = error.cause as McpTransportError;
        assert.match(transport.message, /Unsupported MCP response content-type/);
        assert.equal(transport.raw?.contentType, "text/html");
    });

    it("JSON 语法坏帧与超长响应体：raw.body 逐字节完整保留", async () => {
        const longBody = `{"before":${"x".repeat(4096)},"after":"end"}`;
        const h = makeHarness([{ status: 200, headers: { "content-type": "application/json" }, bodyText: longBody }]);
        const error = await failedOutcome(h.client.listTools(server({ sessionId: "sess-1" })));
        const transport = error.cause as McpTransportError;
        assert.match(transport.message, /not valid JSON/);
        assert.equal(transport.raw?.body, longBody);
        assert.equal(transport.raw?.body.length, longBody.length);
    });

    it("合法 JSON 但非 JSON-RPC 形状（无匹配编号）：同样报带 raw 的错误", async () => {
        const h = makeHarness([{ status: 200, headers: { "content-type": "application/json" }, bodyText: '{"hello":"world"}' }]);
        const error = await failedOutcome(h.client.listTools(server({ sessionId: "sess-1" })));
        const transport = error.cause as McpTransportError;
        assert.match(transport.message, /no matching JSON-RPC message/);
        assert.equal(transport.raw?.body, '{"hello":"world"}');
    });

    it("SSE 全为非法帧：报带 raw 的错误（原文保留）", async () => {
        const h = makeHarness([{ status: 200, headers: { "content-type": "text/event-stream" }, bodyText: "data: {broken\n\n" }]);
        const error = await failedOutcome(h.client.listTools(server({ sessionId: "sess-1" })));
        const transport = error.cause as McpTransportError;
        assert.match(transport.message, /no matching JSON-RPC message/);
        assert.equal(transport.raw?.contentType, "text/event-stream");
        assert.equal(transport.raw?.body, "data: {broken\n\n");
    });

    it("SSE 端到端：注释行与非法帧混入不影响合法帧按编号匹配投递", async () => {
        const body = `: keep-alive\ndata: {"jsonrpc":"2.0","id":1,"result":{"tools":[{"name":"a"}]}}\n\ndata: {broken\n\n`;
        const h = makeHarness([{ status: 200, headers: { "content-type": "text/event-stream" }, bodyText: body }]);
        const listed = await completedSessioned(h.client.listTools(server({ sessionId: "sess-1" })));
        assert.deepEqual(listed.value, [{ name: "a" }]);
    });

    it("JSON 数组响应取编号匹配的那条（带 method 的通知帧跳过）", async () => {
        const body = JSON.stringify([
            { jsonrpc: "2.0", id: 2, result: { tools: [{ name: "wrong" }] } },
            { jsonrpc: "2.0", id: 1, method: "notifications/progress" },
            { jsonrpc: "2.0", id: 1, result: { tools: [{ name: "right" }] } },
        ]);
        const h = makeHarness([{ status: 200, headers: { "content-type": "application/json" }, bodyText: body }]);
        const listed = await completedSessioned(h.client.listTools(server({ sessionId: "sess-1" })));
        assert.deepEqual(listed.value, [{ name: "right" }]);
    });

    it("网络层失败包成 McpTransportError（raw 为 null）", async () => {
        const h = makeHarness([{ failWith: new AppError("INFRA_UNEXPECTED_ERROR", { detail: "fetch failed" }) }]);
        const error = await failedOutcome(h.client.listTools(server({ sessionId: "sess-1" })));
        assert.ok(error.cause instanceof McpTransportError);
        const transport = error.cause as McpTransportError;
        assert.match(transport.message, /MCP request failed/);
        assert.equal(transport.raw, null);
    });
});