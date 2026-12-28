import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { McpToolResultRenderer } from "../../src/internal/domain/component/mcp/mcp-tool-result-formatter.js";
import { BuiltinTools } from "../../src/internal/domain/manager/tool/core/register-builtin-tools.manager.js";
import { McpToolSlug } from "../../src/internal/domain/component/mcp/mcp-tool-name-formatter.js";
import { ToolDefinitionsRegistry } from "../../src/internal/domain/component/tool/tool-definitions.registry.js";
import { ToolRunner } from "../../src/internal/domain/manager/tool/core/tool-runner.manager.js";
import { TOOL_OUTPUT_MAX_BYTES } from "../../src/internal/domain/model/tool/tool-output-limits.js";
import type { BuiltinToolContext } from "../../src/internal/domain/manager/tool/core/builtin-tool-context.manager.js";
import { novelMasterTestFixture } from "../helpers/novel-master-fixture.js";
import { registerInternalRow } from "../helpers/fresh-core.js";
import { mountToolRegistry } from "../helpers/split-tool-registry.js";
import { unwrap, unwrapErr, rejectsErr } from "../helpers/result-unwrap.js";
import { AppErrorOps } from "../../src/api/common/errors/app-error.js";
import { Result } from "../../src/api/common/errors/result.js";
import { Cancelled, Completed, Failed } from "../../src/api/common/errors/outcome.js";
import { AppError } from "../../src/api/common/errors/app-error.js";
import type { McpFailure } from "../../src/internal/domain/model/mcp/mcp-failure.js";
import type { McpServerDto } from "../../src/api/model/mcp/mcp-server.dto.js";
import type { McpEnabledTool } from "../../src/api/model/mcp/mcp-tool-definition.js";

novelMasterTestFixture();

/** 服务器 DTO 假件：注册名与调用链路只触达编号、会话与启用状态。 */
const serverDto = (serverId: string): McpServerDto => ({ id: serverId, sessionId: null, enabled: true } as McpServerDto);

/**
 * 协议桩通道：把一行 MCP 服务器的「查行 + 调工具」装进容器。
 * spec.callTool 收到 (server, toolName, args)、直接回 request（result + abort）；
 * result 装什么 outcome，deps.call 就折成什么 Result/Outcome。
 */
function registerChannel(spec: {
    readonly callTool: (server: McpServerDto, toolName: string, args: unknown) => { readonly result: Promise<unknown>; readonly abort: () => void };
}): void {
    registerInternalRow("mcpManager", {
        queryById: async (id: string) => Result.ok(serverDto(id)),
        saveSession: async () => Result.ok(undefined),
        clearSession: async () => Result.ok(undefined),
    } as never);
    registerInternalRow("mcpProtocolRepository", spec as never);
}

/** 成功 request 假件：content 原样装进 Completed 的 Sessioned 值里。 */
const completed = (content: unknown[], isError = false) => ({ result: Promise.resolve(new Completed({ value: { content, isError }, sessionId: null })), abort: () => undefined });

/** 一条已启用的 MCP 工具入参。 */
const enabledTool = (serverId: string, toolName: string, description: string, inputSchema?: Record<string, unknown>): McpEnabledTool => ({
    server: serverDto(serverId), toolName: McpToolSlug.toolName(serverId, toolName), name: toolName, description, inputSchema,
});

/** 内存 mock ctx：记录 vfs write（overflow-sink 落盘用例），可注入写失败。 */
function makeRecordingCtx(): { readonly ctx: BuiltinToolContext; readonly files: Map<string, string>; readonly setFail: (on: boolean) => void } {
    const files = new Map<string, string>();
    let fail = false;
    const ctx = {
        projectId: "p",
        sessionId: "s",
        vfs: {
            write: async (path: string, content: string) => {
                if (fail) throw new Error("vfs down");
                files.set(path, content);
                return {version: 1};
            },
        },
    } as never;
    return {ctx, files, setFail: (on: boolean) => { fail = on; }};
}

describe("render-mcp-tool-result", () => {
    it("T-M10: text 拼接、image / link / embedded 降级为占位文本，条目间换行", () => {
        const rendered = McpToolResultRenderer.render([
            {type: "text", text: "第一段"},
            {type: "image", data: "base64==", mimeType: "image/png"},
            {type: "resource_link", uri: "file:///tmp/x.txt", name: "x"},
            {type: "resource", resource: {uri: "file:///tmp/y.json", text: '{"a":1}'}},
            {type: "resource", resource: {uri: "file:///tmp/z.bin", blob: "AA=="}},
            {type: "mystery"},
            "非对象条目",
        ]);
        assert.ok(rendered.includes("第一段"));
        assert.ok(rendered.includes("[image content omitted: image/png]"));
        assert.ok(rendered.includes("[resource link: file:///tmp/x.txt]"));
        assert.ok(rendered.includes('{"a":1}'), "embedded resource 自带 text 时透出原文");
        assert.ok(rendered.includes("[resource content omitted: file:///tmp/z.bin]"));
        assert.ok(rendered.includes("[unknown content: mystery]"));
        // 7 条目中非对象条目过滤，余 6 段换行拼接
        assert.equal(rendered.split("\n").length, 6);
        assert.equal(McpToolResultRenderer.render([]), "");
    });
});

describe("register-mcp-tools 产出的外部工具（原 McpToolAdapter 的意图迁移至此）", () => {
    it("T-T2: name 走 slug、description 同步可得；server 未声明参数定义时任意对象入参原样送到调用通道（原工具名），非对象入参按兜底声明拦下", async () => {
        const received: { toolName?: string; args?: unknown }[] = [];
        registerChannel({callTool: (server, toolName, args) => {
            received.push({toolName, args});
            return completed([]);
        }});
        const registry = mountToolRegistry();
        BuiltinTools.registerMcpTools([enabledTool("db", "query", "执行 SQL 查询")]);
        const tool = registry.get("mcp__db__query");
        assert.ok(tool != null);
        assert.equal(tool.name, "mcp__db__query");
        const ctx = makeRecordingCtx().ctx;
        assert.equal(tool.description(ctx), "[MCP:db] 执行 SQL 查询");
        // 经 ToolRunner 走完整调用链：入参按工具的 inputSchema（这里是兜底的空对象声明）校验，通过的对象原值直达 run；
        // 兜底声明要求是对象，裸字符串在本地就拦下（TOOL_INVALID_ARGUMENT），不再送到调用通道。
        const runner = new ToolRunner<BuiltinToolContext>();
        const weird = {sql: "SELECT 1", weird: [1, {x: null}]};
        unwrap(await runner.call("mcp__db__query", weird, ctx));
        await rejectsErr(() => runner.call("mcp__db__query", "裸字符串被拦下", ctx), (e) => AppErrorOps.is(e, "TOOL_INVALID_ARGUMENT"));
        assert.deepEqual(received, [{toolName: "query", args: weird}]);
    });

    it("T-T5: fromRegistry 直接透出工具的 inputSchema——模型侧与声明逐字段相等，不做任何转换", () => {
        const inputSchema = {type: "object", properties: {sql: {type: "string", description: "要执行的 SQL"}, limit: {type: "integer", minimum: 1}}, required: ["sql"]};
        const registry = mountToolRegistry();
        BuiltinTools.registerMcpTools([enabledTool("db", "query", "执行 SQL 查询", inputSchema)]);
        const def = ToolDefinitionsRegistry.fromRegistry(registry.resolveTools(registry.list()), makeRecordingCtx().ctx)[0]?.inputSchema;
        assert.equal(def?.type, "object");
        assert.deepEqual(def?.required, ["sql"]);
        const limit = (def?.properties as Record<string, {type?: string; minimum?: number}>).limit;
        assert.equal(limit.type, "integer");
        assert.equal(limit.minimum, 1);
        // 与声明整对象深相等：不经 zod（转一遍会添 $schema、动键序），任何转换层都不许夹带私货。
        assert.deepEqual(def, inputSchema);
    });

    it("T-T6: server 未声明参数定义 → 模型侧为 {type:\"object\", properties:{}}", () => {
        const registry = mountToolRegistry();
        BuiltinTools.registerMcpTools([enabledTool("db", "query", "执行 SQL 查询")]);
        assert.deepEqual(ToolDefinitionsRegistry.fromRegistry(registry.resolveTools(registry.list()), makeRecordingCtx().ctx)[0]?.inputSchema, {type: "object", properties: {}});
    });

    it("T-T7: 声明含 not / if-then-else → 模型侧原样可见，不再回退为空", () => {
        for (const inputSchema of [{type: "object", properties: {a: {not: {type: "string"}}}}, {type: "object", properties: {a: {type: "string"}}, if: {properties: {a: {const: "x"}}}, then: {required: ["b"]}}]) {
            const registry = mountToolRegistry();
            BuiltinTools.registerMcpTools([enabledTool("db", "query", "执行 SQL 查询", inputSchema)]);
            assert.deepEqual(ToolDefinitionsRegistry.fromRegistry(registry.resolveTools(registry.list()), makeRecordingCtx().ctx)[0]?.inputSchema, inputSchema);
        }
    });

    it("T-M11: 成功 → render 全文 Result.ok；已 abort 的信号沿调用通道触发 request.abort()", async () => {
        let aborts = 0;
        registerChannel({callTool: () => ({result: Promise.resolve(new Completed({value: {content: [{type: "text", text: "查询结果"}], isError: false}, sessionId: null})), abort: () => { aborts += 1; }})});
        const registry = mountToolRegistry();
        BuiltinTools.registerMcpTools([enabledTool("db", "query", "执行 SQL 查询")]);
        const tool = registry.get("mcp__db__query");
        const controller = new AbortController();
        controller.abort();
        const output = unwrap(await tool!.run({sql: "SELECT 1"}, {...makeRecordingCtx().ctx, signal: controller.signal} as never));
        assert.equal(output, "查询结果");
        assert.equal(aborts, 1, "已 abort 的信号应触发 request.abort()");
    });

    it("T-M11: isError: true → Result.err(TOOL_FAILED) 且 detail 含原文，不抛异常", async () => {
        registerChannel({callTool: () => completed([{type: "text", text: "boom 原文"}], true)});
        const registry = mountToolRegistry();
        BuiltinTools.registerMcpTools([enabledTool("db", "query", "执行 SQL 查询")]);
        const tool = registry.get("mcp__db__query");
        const error = unwrapErr(await tool!.run({}, makeRecordingCtx().ctx));
        assert.equal(error.key, "TOOL_FAILED");
        assert.ok(error.message.startsWith("[MCP:db]"));
        assert.ok(error.message.includes("boom 原文"));
    });

    it("T-M11: 连接 / 协议失败 → TOOL_FAILED，detail 带前缀原文、cause 带 McpFailure", async () => {
        const failure: McpFailure = {kind: "server", action: "retry", detail: "gateway down"};
        registerChannel({callTool: () => ({result: Promise.resolve(new Failed(new AppError("INFRA_UNEXPECTED_ERROR", {detail: "call failed"}, {cause: failure}))), abort: () => undefined})});
        const registry = mountToolRegistry();
        BuiltinTools.registerMcpTools([enabledTool("db", "query", "执行 SQL 查询")]);
        const tool = registry.get("mcp__db__query");
        const error = unwrapErr(await tool!.run({}, makeRecordingCtx().ctx));
        assert.equal(error.key, "TOOL_FAILED");
        assert.ok(error.message.startsWith("[MCP:db]"));
        assert.ok(error.message.includes("gateway down"));
        assert.equal(error.details?.cause, failure);
    });

    it("T-M11: 取消（调用通道以 Cancelled outcome 返回）→ TOOL_CANCELLED，不包成 TOOL_FAILED", async () => {
        registerChannel({callTool: () => ({result: Promise.resolve(new Cancelled("user-stop")), abort: () => undefined})});
        const registry = mountToolRegistry();
        BuiltinTools.registerMcpTools([enabledTool("db", "query", "执行 SQL 查询")]);
        const tool = registry.get("mcp__db__query");
        const error = unwrapErr(await tool!.run({}, makeRecordingCtx().ctx));
        assert.equal(error.key, "TOOL_CANCELLED");
    });

    it("调用通道的未知 reject 不再收编：契约违约沿 run reject 上行（由 ToolRunner.call 的 normalizeToolFailure 兜底）", async () => {
        registerChannel({callTool: () => { throw new Error("boom infra"); }});
        const registry = mountToolRegistry();
        BuiltinTools.registerMcpTools([enabledTool("db", "query", "执行 SQL 查询")]);
        const tool = registry.get("mcp__db__query");
        await assert.rejects(tool!.run({}, makeRecordingCtx().ctx), /boom infra/);
    });

    it("T-M10/T-M11: 超 50KB 经 OverflowSink 落盘返回 savedPath；落盘失败回落字节截断", async () => {
        const big = "x".repeat(TOOL_OUTPUT_MAX_BYTES + 100);
        registerChannel({callTool: () => completed([{type: "text", text: big}])});
        const registry = mountToolRegistry();
        BuiltinTools.registerMcpTools([enabledTool("db", "query", "执行 SQL 查询")]);
        const tool = registry.get("mcp__db__query");
        const recording = makeRecordingCtx();
        // 外部工具的 run 成功值契约是 unknown；实际产出渲染文本（本用例即断言其内容）。
        const output = unwrap(await tool!.run({}, recording.ctx)) as string;
        assert.ok(output.includes("保存路径：/projects/p/sessions/s/workplace/tmp/mcp__db__query-"), output);
        assert.equal(recording.files.size, 1);
        const [savedPath, savedContent] = [...recording.files.entries()][0]!;
        assert.ok(savedPath.startsWith("/projects/p/sessions/s/workplace/tmp/mcp__db__query-"));
        assert.ok(savedPath.endsWith(".txt"));
        // 落盘的是截断前全文（sink 会按 300 字符折行排版，剥掉换行后应与原文逐字一致）
        assert.equal(savedContent.replace(/\n/g, ""), big, "落盘的是截断前全文");
        // 落盘失败（vfs.write throw）→ 字节截断降级，异常不冒出 run
        const failing = makeRecordingCtx();
        failing.setFail(true);
        const truncated = unwrap(await tool!.run({}, failing.ctx)) as string;
        assert.ok(truncated.includes(`Output truncated (original ${TOOL_OUTPUT_MAX_BYTES + 100} bytes).`));
        assert.ok(truncated.length < big.length);
    });
});